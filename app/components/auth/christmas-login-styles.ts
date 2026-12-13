const classNames = [
  "a", "arm", "arriving", "aurora", "b", "back", "beat", "below", "bl", "blessing",
  "boarding", "bob", "br", "brandBadge", "brows", "bstar", "btn", "btns", "bubble", "build",
  "bulbs", "caption", "check", "cool", "count", "cover", "cross", "depart", "dig", "drv",
  "err", "eye", "eyes", "face", "field", "fielderr", "flip", "float", "fly", "front", "fx",
  "g2", "g3", "ghost", "gift", "glint", "grab", "green", "grid2", "handL", "handR", "held",
  "help", "hero", "hint", "holder", "homeLink", "hop", "inner", "is-register", "jumping", "land",
  "lang", "languageButton", "launch", "leave2", "leaving", "lede", "lights", "linkbtn", "loginError",
  "ltr", "meter", "moon", "mouth", "mute", "note", "ok", "on", "opened", "opt", "org", "orn",
  "out", "paper", "pending", "pop", "pull", "pw", "reach", "ready", "registerBackLink", "registerFace",
  "registration", "registrationCard", "registrationPlaceholder", "rest2", "rideW", "rod", "root", "row",
  "sack", "sad", "santa", "santaButton", "scene", "sdrv", "seated", "shades", "shake", "shoot",
  "showbtn", "skip", "sky", "sleigh", "sn", "spark", "stage", "star", "status", "steps", "stickers",
  "switch", "tagline", "takeoff", "talk", "tear", "tiles", "topActions", "topbar", "trail", "tuck",
  "turn", "unfurl", "w3", "wink", "wm-ar", "wordmark",
] as const;

/** Prefix every authored class to keep the global CSS isolated from app styles. */
const styles = Object.fromEntries(classNames.map((name) => [name, `xmas-${name}`])) as Record<string, string>;

export default styles;
