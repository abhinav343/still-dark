// The descriptions and input rules of this dome's actions, shared by its own page and by
// the bridge to other sites, so one set of instructions fits both.

const POSITION = {
  raDeg: { type: "number", minimum: 0, maximum: 360, description: "Right ascension in degrees, J2000." },
  decDeg: { type: "number", minimum: -90, maximum: 90, description: "Declination in degrees, J2000." },
};
const STAR = {
  vmag: { type: "number", minimum: -2, maximum: 30, description: "The star's V magnitude." },
  depthPct: { type: "number", minimum: 0, maximum: 100, description: "The depth of the dip in percent." },
};
const TIMES = {
  start: { type: "string", minLength: 16, maxLength: 24, description: "Start in UTC, such as 2027-01-14T21:35Z." },
  end: { type: "string", minLength: 16, maxLength: 24, description: "End in UTC, such as 2027-01-15T00:50Z." },
};

export const SPECS = {
  get_dome: {
    name: "get_dome",
    description: "Read this observatory's name, area, telescope size, whether it is a demo, and its limits: lowest altitude, Sun limit, faintest star, smallest dip and closed nights. Changes nothing.",
    effect: "read",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
  check_window: {
    name: "check_window",
    description: "Check whether this telescope can observe a star in a window of time. Returns canHelp, the segments offered, the reasons for any part it cannot offer, and the cloud forecast in percent (null when there is none). Call it for every question about observing a star at a time. Changes nothing and books nothing.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["raDeg", "decDeg", "vmag", "depthPct", "start", "end"],
      properties: {
        ...POSITION,
        ...STAR,
        ...TIMES,
      },
    },
  },
  hold_time: {
    name: "hold_time",
    description: "Hold a time for a star. Call it only when asked to hold time, with a segment that website_check_window offered. Pass the magnitude and depth when they are given. The visitor sees the details and confirms or refuses; never ask for a name or contact. Returns the reference, start and end, or ok false with a reason.",
    effect: "irreversible",
    inputSchema: { type: "object", additionalProperties: false, required: ["raDeg", "decDeg", "start", "end"], properties: { ...POSITION, ...STAR, ...TIMES } },
  },
};
