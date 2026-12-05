//! Shared constants for the WASM <-> TypeScript contract.
//!
//! Every constant here is mirrored in `web/src/contract.ts`. Do not change a
//! value without changing the TypeScript mirror and `docs/CONTRACT.md`.

// ---- typed-array strides (floats per record) -------------------------------
pub const CAR_STRIDE: usize = 10;
pub const PED_STRIDE: usize = 10;
pub const RAIN_STRIDE: usize = 5;
pub const RIPPLE_STRIDE: usize = 4;
pub const SIGN_STATE_STRIDE: usize = 2;
pub const LAMP_STATE_STRIDE: usize = 2;
pub const SIGNAL_STATE_STRIDE: usize = 1;
pub const ENV_STRIDE: usize = 16;
pub const EVENT_STRIDE: usize = 8;

// ---- hard capacity limits --------------------------------------------------
pub const MAX_CARS: usize = 64;
pub const MAX_PEDS: usize = 96;
pub const MAX_RAIN: usize = 12000;
pub const MAX_RIPPLES: usize = 24;
pub const MAX_EVENTS: usize = 8;

// ---- car record layout (CAR_STRIDE = 10) -----------------------------------
pub const CAR_X: usize = 0;
pub const CAR_Z: usize = 1;
pub const CAR_HEADING: usize = 2; // radians, 0 = +X, PI/2 = +Z
pub const CAR_SPEED: usize = 3; // m/s
pub const CAR_LENGTH: usize = 4;
pub const CAR_WIDTH: usize = 5;
pub const CAR_HEIGHT: usize = 6;
pub const CAR_KIND: usize = 7; // 0 sedan, 1 van, 2 truck, 3 taxi
pub const CAR_TINT: usize = 8; // 0..5 palette index
pub const CAR_BRAKE: usize = 9; // 1.0 when braking / stopped at a light

// ---- pedestrian record layout (PED_STRIDE = 10) -----------------------------
pub const PED_X: usize = 0;
pub const PED_Z: usize = 1;
pub const PED_HEADING: usize = 2;
pub const PED_SPEED: usize = 3;
pub const PED_STATE: usize = 4; // 0 walk, 1 wait, 2 cross, 3 idle
pub const PED_UMBRELLA: usize = 5; // 0 or 1
pub const PED_SCALE: usize = 6; // height multiplier around 1.0
pub const PED_PHASE: usize = 7; // walk-cycle phase in radians
pub const PED_TINT: usize = 8; // 0..5 palette index
pub const PED_RESERVED: usize = 9;

// ---- rain record layout (RAIN_STRIDE = 5) ----------------------------------
pub const RAIN_X: usize = 0;
pub const RAIN_Y: usize = 1;
pub const RAIN_Z: usize = 2;
pub const RAIN_LEN: usize = 3; // streak length in metres (small for snow)
pub const RAIN_ALPHA: usize = 4; // 0..1

// ---- ripple record layout (RIPPLE_STRIDE = 4) ------------------------------
pub const RIPPLE_X: usize = 0;
pub const RIPPLE_Z: usize = 1;
pub const RIPPLE_AGE: usize = 2; // seconds since spawn
pub const RIPPLE_STRENGTH: usize = 3; // 0..1, fades with age

// ---- sign / lamp / signal state layouts ------------------------------------
pub const SIGN_STATE_INTENSITY: usize = 0; // 0..2 (1 = normal)
pub const SIGN_STATE_GLITCH: usize = 1; // 0..1
pub const LAMP_STATE_ON: usize = 0; // 0 or 1
pub const LAMP_STATE_INTENSITY: usize = 1; // 0..1

// ---- env record layout (ENV_STRIDE = 16) -----------------------------------
pub const ENV_TIME_OF_DAY: usize = 0; // 0..24 hours
pub const ENV_DAY_FACTOR: usize = 1; // 0 = night, 1 = full day
pub const ENV_NEON_LEVEL: usize = 2; // 0..1 neon brightness
pub const ENV_WINDOW_LIT: usize = 3; // 0..1 fraction of lit windows
pub const ENV_TRAFFIC_DENSITY: usize = 4; // 0..1 target car density
pub const ENV_RAIN: usize = 5; // 0..1 rain intensity
pub const ENV_WETNESS: usize = 6; // 0..1 ground wetness (lags rain)
pub const ENV_FOG: usize = 7; // 0..1
pub const ENV_WIND: usize = 8; // 0..1
pub const ENV_SNOW: usize = 9; // 0..1 snow intensity
pub const ENV_LIGHTNING: usize = 10; // 0..1 flash (filled by World from Events)
pub const ENV_CLOUD: usize = 11; // 0..1 cloud cover
pub const ENV_WATER_AMP: usize = 12; // 0..2 water wave amplitude scale
pub const ENV_STREET_LIGHT: usize = 13; // 0..1 automatic street lamp level
pub const ENV_PED_DENSITY: usize = 14; // 0..1 target pedestrian density
pub const ENV_SIM_TIME: usize = 15; // seconds of simulated time

// ---- signal states ---------------------------------------------------------
pub const SIGNAL_GREEN: u8 = 0;
pub const SIGNAL_YELLOW: u8 = 1;
pub const SIGNAL_RED: u8 = 2;

// ---- weather kinds ---------------------------------------------------------
pub const WEATHER_CLEAR: u32 = 0;
pub const WEATHER_RAIN: u32 = 1;
pub const WEATHER_FOG: u32 = 2;
pub const WEATHER_SNOW: u32 = 3;
pub const WEATHER_STORM: u32 = 4;
pub const WEATHER_KIND_COUNT: u32 = 5;

// ---- event kinds (EVENT_STRIDE = 8: kind + 7 params) -----------------------
pub const EVENT_UFO: u32 = 0; // p0 startX, p1 startY, p2 startZ, p3 endX, p4 endZ, p5 duration, p6 seed
pub const EVENT_CAT: u32 = 1; // p0 startX, p1 startZ, p2 endX, p3 endZ, p4 duration, p5 seed, p6 -
pub const EVENT_NEON_FLASH: u32 = 2; // p0 duration, p1 intensity
pub const EVENT_LIGHTNING: u32 = 3; // p0 intensity, p1 x, p2 z, p3 duration
pub const EVENT_BLACKOUT: u32 = 4; // p0 duration

// ---- layout enums ----------------------------------------------------------
pub const AXIS_X: u8 = 0; // lane / crosswalk runs along X
pub const AXIS_Z: u8 = 1; // lane / crosswalk runs along Z
pub const SIGN_HORIZONTAL: u32 = 0;
pub const SIGN_VERTICAL: u32 = 1;
pub const SIGN_ROOFTOP: u32 = 2;
pub const PROP_BENCH: u32 = 0;
pub const PROP_VENDING: u32 = 1;
pub const PROP_BIN: u32 = 2;
pub const PROP_HYDRANT: u32 = 3;
pub const PROP_TREE: u32 = 4;
pub const PROP_RAILING: u32 = 5;
pub const PROP_BOLLARD: u32 = 6;
pub const PROP_KIOSK: u32 = 7;
pub const PROP_MANHOLE: u32 = 8;
pub const PROP_CRATE: u32 = 9;
pub const PROP_KIND_COUNT: u32 = 10;
pub const ROOF_FLAT: u32 = 0;
pub const ROOF_TANK: u32 = 1;
pub const ROOF_ANTENNA: u32 = 2;
pub const ROOF_BILLBOARD_FRAME: u32 = 3;
