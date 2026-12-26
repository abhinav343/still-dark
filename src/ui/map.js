// The flat world map: yellow daylight, an amber twilight band and the hard-edged ink night.
import { subsolarPoint } from "./sky/index.js";

const SVG = "http://www.w3.org/2000/svg";
const RAD = Math.PI / 180;
const FULL = { west: -180, east: 180, south: -57, north: 74 };
// On a narrow screen the empty Pacific is left out, unless a site is there.
const NARROW = { west: -98, east: 172, south: -57, north: 72 };

function make(name, attributes = {}, ...children) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

/** Latitudes at one longitude where the Sun is below an altitude: [south, north] or null. */
function darkSpan(sun, lonDeg, altDeg) {
  const a = Math.sin(sun.sunLatDeg * RAD);
  const b = Math.cos(sun.sunLatDeg * RAD) * Math.cos((lonDeg - sun.sunLonDeg) * RAD);
  const size = Math.hypot(a, b);
  const c = Math.sin(altDeg * RAD) / (size || 1e-9);
  if (c <= -1) return null;
  const centre = Math.atan2(a, b);
  const half = Math.acos(Math.min(1, c));
  for (const turn of [-2, -1, 0, 1, 2]) {
    const from = Math.max(-Math.PI / 2, centre + half + turn * 2 * Math.PI);
    const to = Math.min(Math.PI / 2, centre + 2 * Math.PI - half + turn * 2 * Math.PI);
    if (to > from) return [from / RAD, to / RAD];
  }
  return null;
}

export class NightMap {
  /** `land` is a list of outline rings, each [[lon, lat], ...]. */
  constructor(host, land) {
    this.host = host;
    this.land = land;
    this.sites = [];
    this.sun = subsolarPoint(Date.now());
    this.darkAlt = -12;
    this.svg = make("svg", { "aria-hidden": "true", focusable: "false" });
    this.labels = document.createElement("ul");
    this.labels.className = "map-sites";
    this.key = document.createElement("p");
    this.key.className = "map-key";
    for (const [name, text] of [["day", "Day"], ["dusk", "Twilight"], ["night", "Dark enough to observe"]]) {
      const item = document.createElement("span");
      item.className = `key-${name}`;
      item.textContent = text;
      this.key.append(item);
    }
    host.replaceChildren(this.svg, this.labels, this.key);
    this.layout();
    new ResizeObserver(() => this.layout()).observe(host);
  }

  x(lon) { return ((lon - this.view.west) / (this.view.east - this.view.west)) * this.width; }
  y(lat) { return ((this.view.north - lat) / (this.view.north - this.view.south)) * this.height; }

  layout() {
    const width = Math.round(this.host.clientWidth);
    const height = Math.round(this.host.clientHeight);
    if (!width || !height) return;
    const fits = this.sites.every((s) => s.lonDeg > NARROW.west + 6 && s.lonDeg < NARROW.east - 6);
    const view = width < 700 && fits ? NARROW : FULL;
    if (width === this.width && height === this.height && view === this.view) return;
    Object.assign(this, { width, height, view });
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const outline = this.land.map((ring) => this.outline(ring)).join("");
    this.duskPath = make("path");
    this.nightPath = make("path");
    this.disc = make("circle", { r: width < 700 ? 13 : 24, class: "sun-disc" });
    const layer = (name, clip) => make("g", clip ? { class: name, "clip-path": `url(#${clip})` } : { class: name },
      make("rect", { width, height, class: "sea" }), make("path", { d: outline, class: "land" }));
    this.svg.replaceChildren(
      make("defs", {}, make("clipPath", { id: "dusk-clip" }, this.duskPath), make("clipPath", { id: "night-clip" }, this.nightPath)),
      layer("m-day"), this.disc, layer("m-dusk", "dusk-clip"), layer("m-night", "night-clip"));
    this.drawNight();
    this.placeSites();
  }

  /** One coastline. A ring that crosses 180 degrees is drawn once at each edge of the map. */
  outline(ring) {
    let turn = 0;
    let before = ring[0][0];
    let [least, most] = [180, -180];
    const points = ring.map(([lon, lat]) => {
      if (lon - before > 180) turn -= 360;
      if (before - lon > 180) turn += 360;
      before = lon;
      least = Math.min(least, lon + turn);
      most = Math.max(most, lon + turn);
      return [lon + turn, lat];
    });
    const draw = (shift) => `M${points.map(([lon, lat]) => `${this.x(lon + shift).toFixed(1)} ${this.y(lat).toFixed(1)}`).join("L")}Z`;
    return draw(0) + (least < -180 ? draw(360) : "") + (most > 180 ? draw(-360) : "");
  }

  shape(altDeg) {
    const step = Math.max(1, this.width / 900);
    let path = "";
    let top = [];
    let bottom = [];
    const close = () => {
      if (top.length > 1) path += `M${top.join("L")}L${bottom.reverse().join("L")}Z`;
      top = [];
      bottom = [];
    };
    for (let x = 0; x <= this.width + step; x += step) {
      const lon = this.view.west + (x / this.width) * (this.view.east - this.view.west);
      const span = darkSpan(this.sun, lon, altDeg);
      if (!span) { close(); continue; }
      top.push(`${x.toFixed(1)} ${this.y(span[1]).toFixed(1)}`);
      bottom.push(`${x.toFixed(1)} ${this.y(span[0]).toFixed(1)}`);
    }
    close();
    return path;
  }

  drawNight() {
    if (!this.width) return;
    this.duskPath.setAttribute("d", this.shape(0));
    this.nightPath.setAttribute("d", this.shape(this.darkAlt));
    this.disc.setAttribute("cx", this.x(this.sun.sunLonDeg));
    this.disc.setAttribute("cy", this.y(this.sun.sunLatDeg));
  }

  setTime(ms) {
    this.sun = subsolarPoint(ms);
    this.drawNight();
  }

  /** sites: [{ id, label, latDeg, lonDeg, home, active, state }]. `state` is a short phrase. */
  setSites(sites) {
    const moved = sites.map((s) => `${s.id}${s.latDeg},${s.lonDeg}`).join() !== this.sites.map((s) => `${s.id}${s.latDeg},${s.lonDeg}`).join();
    this.sites = sites;
    if (moved || this.labels.children.length !== sites.length) {
      this.labels.replaceChildren(...sites.map(() => {
        const item = document.createElement("li");
        const text = document.createElement("p");
        text.append(document.createElement("b"), document.createElement("span"));
        item.append(document.createElement("i"), text);
        return item;
      }));
      this.layout();
      this.placeSites();
    }
    sites.forEach((site, i) => {
      const item = this.labels.children[i];
      const [name, state] = item.lastChild.children;
      item.className = [site.home ? "is-home" : "is-dome", site.active ? "is-active" : ""].join(" ").trim();
      if (name.textContent !== site.label) name.textContent = site.label;
      const beyond = site.latDeg > this.view?.north || site.latDeg < this.view?.south;
      const words = beyond ? `${site.state}, off this map at ${Math.abs(site.latDeg).toFixed(0)}° ${site.latDeg < 0 ? "S" : "N"}` : site.state;
      if (state.textContent !== words) state.textContent = words;
    });
  }

  placeSites() {
    if (!this.width) return;
    this.sites.forEach((site, i) => {
      const item = this.labels.children[i];
      if (!item) return;
      const x = this.x(site.lonDeg);
      item.style.left = `${x}px`;
      // Places nearer a pole than the map reaches stand at its edge, with a note.
      item.style.top = `${Math.max(34, Math.min(this.height - 40, this.y(site.latDeg)))}px`;
      item.dataset.side = x > this.width * 0.72 ? "left" : "right";
    });
  }
}
