//! Procedural block layout: the single source of truth for the static scene.
//!
//! The struct definitions in this file are part of the cross-language contract
//! (`docs/CONTRACT.md`, mirrored by `web/src/contract.ts`). Field names are
//! serialised as camelCase JSON.
//!
//! `generate()` builds a complete block from a single seed. Every random
//! decision comes from `Rng` (no clocks, no hash-map iteration order), so the
//! same seed always yields byte-identical JSON while different seeds yield
//! visibly different streets.

use serde::{Deserialize, Serialize};

use crate::consts::*;
use crate::rng::Rng;

/// Axis-aligned rectangle on the ground plane (X/Z).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    pub x0: f32,
    pub x1: f32,
    pub z0: f32,
    pub z1: f32,
}

/// Playable/visible bounds of the block.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bounds {
    pub min_x: f32,
    pub max_x: f32,
    pub min_z: f32,
    pub max_z: f32,
}

/// One driving lane. `axis` is `AXIS_X` (lane runs along X, `coord` is its Z
/// centre) or `AXIS_Z` (lane runs along Z, `coord` is its X centre).
/// `dir` is +1 / -1 along the axis; `start`/`end` bound the drivable span.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lane {
    pub id: u32,
    pub axis: u8,
    pub coord: f32,
    pub start: f32,
    pub end: f32,
    pub dir: i8,
    pub width: f32,
}

/// Zebra crossing. `axis` is the axis the *pedestrian walks along*
/// (`AXIS_Z` = crossing the main street, `AXIS_X` = crossing the cross street).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Crosswalk {
    pub id: u32,
    pub x0: f32,
    pub x1: f32,
    pub z0: f32,
    pub z1: f32,
    pub axis: u8,
}

/// Stop line for one lane, drawn on the road before the intersection.
/// `pos` is the coordinate along the lane axis, `coord` the perpendicular
/// centre, `width` the painted length.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopLine {
    pub id: u32,
    pub lane_id: u32,
    pub axis: u8,
    pub pos: f32,
    pub coord: f32,
    pub width: f32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Road {
    /// Main street, runs along X.
    pub main: Rect,
    /// Cross street, runs along Z, ends at the canal quay (T junction).
    pub cross: Rect,
    /// Overlap of main and cross.
    pub intersection: Rect,
    pub lanes: Vec<Lane>,
    pub crosswalks: Vec<Crosswalk>,
    pub stop_lines: Vec<StopLine>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Canal {
    pub x0: f32,
    pub x1: f32,
    pub z0: f32,
    pub z1: f32,
    /// Height of the water surface (negative: below street level).
    pub water_y: f32,
    /// Height of the quay edge (street level).
    pub quay_y: f32,
}

/// A deck crossing the canal (the cross street continues over it).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bridge {
    pub x0: f32,
    pub x1: f32,
    pub z0: f32,
    pub z1: f32,
    /// Height of the drivable deck surface (flush with the street).
    pub deck_y: f32,
}

/// A building. Local frame: width along local X, depth along local Z, the
/// *front* facade is local +Z. `rot_y` rotates that frame about Y
/// (0 = front faces world +Z, i.e. towards the street and the camera).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Building {
    pub id: u32,
    pub x: f32,
    pub z: f32,
    pub w: f32,
    pub d: f32,
    pub h: f32,
    pub rot_y: f32,
    /// Facade style 0..3 (TS decides the look).
    pub style: u32,
    /// Base tint index 0..5 into the theme building palette.
    pub tint: u32,
    /// Window grid on the front facade (and the two side facades).
    pub window_cols: u32,
    pub window_rows: u32,
    /// Per-building seed for the lit-window pattern.
    pub seed: u32,
    /// `ROOF_*` constant.
    pub roof_kind: u32,
    /// World position of the roof prop (tank / antenna / billboard frame).
    pub roof_x: f32,
    pub roof_z: f32,
}

/// A neon sign. Same local frame as buildings: the readable face is local +Z.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sign {
    pub id: u32,
    /// `SIGN_HORIZONTAL` / `SIGN_VERTICAL` / `SIGN_ROOFTOP`.
    pub kind: u32,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub w: f32,
    pub h: f32,
    pub rot_y: f32,
    /// 0..5 index into the theme neon palette.
    pub color_index: u32,
    /// Neon text (may be empty for pure-shape signs).
    pub text: String,
    /// 0 = text panel, 1 = tube frame + text, 2 = shape only, 3 = double line.
    pub style: u32,
    pub building_id: u32,
    /// 0..1 how much this sign flickers on its own.
    pub flicker: f32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lamp {
    pub id: u32,
    pub x: f32,
    pub z: f32,
    pub height: f32,
    /// Unit vector from the pole towards the road (arm direction).
    pub arm_dir_x: f32,
    pub arm_dir_z: f32,
    pub arm_len: f32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrafficLight {
    pub id: u32,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    /// Direction the lamp head faces (towards oncoming traffic).
    pub rot_y: f32,
    /// `AXIS_X` = controls main-street traffic, `AXIS_Z` = cross street.
    pub axis: u8,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Prop {
    pub id: u32,
    /// `PROP_*` constant.
    pub kind: u32,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub rot_y: f32,
    pub scale: f32,
    /// Length in metres, only used by `PROP_RAILING` (segment along local X).
    pub len: f32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub seed: u32,
    pub bounds: Bounds,
    pub road: Road,
    pub canal: Canal,
    pub bridges: Vec<Bridge>,
    pub sidewalks: Vec<Rect>,
    pub buildings: Vec<Building>,
    pub signs: Vec<Sign>,
    pub lamps: Vec<Lamp>,
    pub traffic_lights: Vec<TrafficLight>,
    pub props: Vec<Prop>,
}

impl Layout {
    /// Serialise to the JSON string handed to TypeScript.
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("layout serialisation cannot fail")
    }

    /// Number of crosswalks (used by the pedestrian / traffic hand-off).
    pub fn crosswalk_count(&self) -> usize {
        self.road.crosswalks.len()
    }
}

// ---------------------------------------------------------------------------
// Generator constants (see `docs/CONTRACT.md` §1 and §4)
// ---------------------------------------------------------------------------

/// Street extent along X.
const STREET_MIN_X: f32 = -130.0;
const STREET_MAX_X: f32 = 130.0;
/// The block reaches further back (far side) and towards the camera (near side).
const STREET_MIN_Z: f32 = -70.0;
const STREET_MAX_Z: f32 = 46.0;
/// Main street carriageway (4 lanes of 3.5 m).
const MAIN_Z0: f32 = -7.0;
const MAIN_Z1: f32 = 7.0;
/// Canal water band and the street level of its quays.
const CANAL_Z0: f32 = 12.0;
const CANAL_Z1: f32 = 36.0;
const CANAL_WATER_Y: f32 = -1.6;
const QUAY_Y: f32 = 0.0;
/// Half width of the cross street carriageway and of the bridge deck.
const CROSS_HALF_W: f32 = 4.0;
const BRIDGE_HALF_W: f32 = 5.0;
/// The cross street reaches the far quay (z = -70) and stops at the near quay.
const CROSS_Z0: f32 = -70.0;
const CROSS_Z1: f32 = 44.0;
/// Facade plane of the street-front row and of the skyline row behind it.
const FRONT_FACADE_Z: f32 = -12.0;
const BACKDROP_FACADE_Z: f32 = -38.0;
/// Half width of the gap the cross street cuts into the building rows.
const CROSS_CLEARANCE: f32 = 8.0;
/// Building rows start / end a little inside the street bounds.
const ROW_MIN_X: f32 = -128.0;
const ROW_MAX_X: f32 = 128.0;
/// Lamp rows and their arm direction (pointing at the carriageway).
const LAMP_NEAR_Z: f32 = 8.6;
const LAMP_FAR_Z: f32 = -8.6;
/// Quay railings: far edge (street side of the canal) and near edge.
const RAIL_FAR_Z: f32 = 11.6;
const RAIL_NEAR_Z: f32 = 36.4;
const RAIL_SEG_LEN: f32 = 8.0;
/// Traffic light head height.
const SIGNAL_Y: f32 = 5.2;
/// Minimum free distance (metres) between a prop and a lamp pole.
const LAMP_CLEARANCE: f32 = 1.2;

/// Shop words used for the neon signs (short enough to fit the sign panels).
const CN_WORDS: [&str; 22] = [
    "霓虹", "酒吧", "拉面", "咖啡", "电玩", "旅馆", "书店", "火锅", "烧烤", "寿司", "药局", "洗衣",
    "发廊", "台球", "网吧", "夜市", "照相", "按摩", "牙科", "泡面", "小酒馆", "深夜屋",
];
const EN_WORDS: [&str; 22] = [
    "BAR", "RAMEN", "CAFE", "MOTEL", "BOOKS", "ARCADE", "SAUNA", "NOODLE", "PIZZA", "HOTEL", "BEER",
    "SUSHI", "LAUNDRY", "RECORDS", "CLINIC", "PHOTO", "TOYS", "CLUB", "GRILL", "TEA", "DISCO", "SHOES",
];

/// Kinds of street furniture, weighted towards trees and vending machines.
const FURNITURE_KINDS: [u32; 18] = [
    PROP_BENCH,
    PROP_BENCH,
    PROP_TREE,
    PROP_TREE,
    PROP_TREE,
    PROP_VENDING,
    PROP_VENDING,
    PROP_BIN,
    PROP_BIN,
    PROP_HYDRANT,
    PROP_BOLLARD,
    PROP_BOLLARD,
    PROP_BOLLARD,
    PROP_MANHOLE,
    PROP_MANHOLE,
    PROP_KIOSK,
    PROP_CRATE,
    PROP_CRATE,
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/// Uniform float in `[lo, hi)`; `lo` is returned for an empty range.
fn rng_range(rng: &mut Rng, lo: f32, hi: f32) -> f32 {
    if hi <= lo {
        lo
    } else {
        lo + (hi - lo) * rng.next_f32()
    }
}

/// Split `total` metres into `n` parts, each inside `[lo, hi]`.
fn split_lengths(rng: &mut Rng, n: usize, total: f32, lo: f32, hi: f32) -> Vec<f32> {
    let mut parts = vec![lo; n];
    if n == 0 {
        return parts;
    }
    let mut extra = (total - lo * n as f32).max(0.0);
    let cap = (hi - lo) * n as f32;
    if extra > cap {
        extra = cap;
    }
    // Shuffle the order so the extra width is spread unevenly.
    let mut order: Vec<usize> = (0..n).collect();
    for i in (1..n).rev() {
        let j = rng.range_u32(0, i as u32 + 1) as usize;
        order.swap(i, j);
    }
    let mut guard = 0;
    while extra > 0.001 && guard < 64 {
        guard += 1;
        let mut moved = false;
        for &i in &order {
            let room = hi - parts[i];
            if room <= 0.001 {
                continue;
            }
            let want = (extra * rng.range_f32(0.15, 1.0)).min(extra).min(room);
            if want <= 0.0 {
                continue;
            }
            parts[i] += want;
            extra -= want;
            moved = true;
            if extra <= 0.001 {
                break;
            }
        }
        if !moved {
            break;
        }
    }
    if extra > 0.001 {
        for &i in &order {
            let room = hi - parts[i];
            if room <= 0.001 {
                continue;
            }
            let add = extra.min(room);
            parts[i] += add;
            extra -= add;
            if extra <= 0.001 {
                break;
            }
        }
    }
    parts
}

/// Distribute `total` metres over `n` gaps, none longer than `max_gap`.
fn split_gaps(rng: &mut Rng, n: usize, total: f32, max_gap: f32) -> Vec<f32> {
    let mut gaps = vec![0.0f32; n];
    if n == 0 {
        return gaps;
    }
    let mut left = total.max(0.0);
    for (i, gap) in gaps.iter_mut().enumerate() {
        let slots = (n - i) as f32;
        let share = (left / slots) * rng.range_f32(0.35, 1.0);
        let g = share.min(max_gap).min(left);
        *gap = g;
        left -= g;
    }
    // Hand the remainder to the gaps that still have room.
    let mut i = 0;
    let mut guard = 0;
    while left > 0.001 && guard < 2 * n + 4 {
        guard += 1;
        let room = max_gap - gaps[i];
        if room > 0.001 {
            let add = room.min(left);
            gaps[i] += add;
            left -= add;
        }
        i = (i + 1) % n;
    }
    gaps
}

/// How many buildings fit into a segment of `len` metres.
fn building_count(len: f32, target_w: f32) -> usize {
    let mut n = (len / target_w.max(1.0)).round() as usize;
    // A building is at least 10 m wide, the widest possible building plus a
    // 1.5 m gap must still fit into the segment.
    let max_n = ((len / 10.0).floor() as usize).max(1);
    let min_n = (((len + 1.5) / 25.5).ceil() as usize).max(1);
    if n < min_n {
        n = min_n;
    }
    if n > max_n {
        n = max_n;
    }
    n.max(1)
}

/// Number of window columns / rows of a facade.
fn window_grid(w: f32, h: f32) -> (u32, u32) {
    let cols = (w / 2.4).floor();
    let rows = (h / 3.2).floor();
    (
        if cols < 1.0 { 1 } else { cols as u32 },
        if rows < 1.0 { 1 } else { rows as u32 },
    )
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

/// Build the block for `seed`. Deterministic: same seed => same layout.
pub fn generate(seed: u32) -> Layout {
    let mut rng = Rng::new(seed);

    // --- where the cross street cuts the main street ------------------------
    let x0 = cross_street_x(&mut rng);

    // --- carriageways --------------------------------------------------------
    let main = Rect { x0: STREET_MIN_X, x1: STREET_MAX_X, z0: MAIN_Z0, z1: MAIN_Z1 };
    let cross = Rect {
        x0: x0 - CROSS_HALF_W,
        x1: x0 + CROSS_HALF_W,
        z0: CROSS_Z0,
        z1: CROSS_Z1,
    };
    let intersection = Rect {
        x0: x0 - CROSS_HALF_W,
        x1: x0 + CROSS_HALF_W,
        z0: MAIN_Z0,
        z1: MAIN_Z1,
    };

    // --- lanes: 4 on the main street, 2 on the cross street ------------------
    let lanes = vec![
        Lane { id: 0, axis: AXIS_X, coord: 5.25, start: STREET_MIN_X, end: STREET_MAX_X, dir: 1, width: 3.5 },
        Lane { id: 1, axis: AXIS_X, coord: 1.75, start: STREET_MIN_X, end: STREET_MAX_X, dir: 1, width: 3.5 },
        Lane { id: 2, axis: AXIS_X, coord: -1.75, start: STREET_MIN_X, end: STREET_MAX_X, dir: -1, width: 3.5 },
        Lane { id: 3, axis: AXIS_X, coord: -5.25, start: STREET_MIN_X, end: STREET_MAX_X, dir: -1, width: 3.5 },
        Lane { id: 4, axis: AXIS_Z, coord: x0 - 2.0, start: CROSS_Z0, end: CROSS_Z1, dir: 1, width: 3.5 },
        Lane { id: 5, axis: AXIS_Z, coord: x0 + 2.0, start: CROSS_Z0, end: CROSS_Z1, dir: -1, width: 3.5 },
    ];

    // --- one stop line per lane, on the approach side of the intersection ----
    let mut stop_lines = Vec::with_capacity(lanes.len());
    for lane in &lanes {
        let pos = if lane.axis == AXIS_X {
            if lane.dir > 0 {
                x0 - 9.5
            } else {
                x0 + 9.5
            }
        } else if lane.dir > 0 {
            -12.5
        } else {
            12.5
        };
        stop_lines.push(StopLine {
            id: stop_lines.len() as u32,
            lane_id: lane.id,
            axis: lane.axis,
            pos,
            coord: lane.coord,
            width: lane.width,
        });
    }

    // --- crosswalks ----------------------------------------------------------
    let mut crosswalks = vec![
        // Two crossings of the main street, one on each side of the junction.
        Crosswalk { id: 0, x0: x0 - 8.0, x1: x0 - 5.0, z0: MAIN_Z0, z1: MAIN_Z1, axis: AXIS_Z },
        Crosswalk { id: 1, x0: x0 + 5.0, x1: x0 + 8.0, z0: MAIN_Z0, z1: MAIN_Z1, axis: AXIS_Z },
        // One crossing of the cross street, on the far side.
        Crosswalk { id: 2, x0: x0 - 4.0, x1: x0 + 4.0, z0: -11.0, z1: -8.0, axis: AXIS_X },
    ];
    if rng.chance(0.6) {
        // ... and sometimes a second one on the near side of the junction.
        crosswalks.push(Crosswalk { id: 3, x0: x0 - 4.0, x1: x0 + 4.0, z0: 8.0, z1: 11.0, axis: AXIS_X });
    }

    // --- traffic lights (see CONTRACT §4 for the facing convention) ----------
    let half_pi = std::f32::consts::FRAC_PI_2;
    let traffic_lights = vec![
        // main street, +X bound traffic (z > 0 lanes) approaches from -X
        TrafficLight { id: 0, x: x0 - 9.5, y: SIGNAL_Y, z: 7.6, rot_y: -half_pi, axis: AXIS_X },
        // main street, -X bound traffic (z < 0 lanes) approaches from +X
        TrafficLight { id: 1, x: x0 + 9.5, y: SIGNAL_Y, z: -7.6, rot_y: half_pi, axis: AXIS_X },
        // cross street, +Z bound traffic approaches from -Z
        TrafficLight { id: 2, x: x0 - 4.6, y: SIGNAL_Y, z: -12.5, rot_y: std::f32::consts::PI, axis: AXIS_Z },
        // cross street, -Z bound traffic approaches from +Z
        TrafficLight { id: 3, x: x0 + 4.6, y: SIGNAL_Y, z: 12.5, rot_y: 0.0, axis: AXIS_Z },
    ];

    // --- sidewalks ------------------------------------------------------------
    let sidewalks = vec![
        // far side of the main street
        Rect { x0: STREET_MIN_X, x1: x0 - CROSS_HALF_W, z0: -12.0, z1: -7.0 },
        Rect { x0: x0 + CROSS_HALF_W, x1: STREET_MAX_X, z0: -12.0, z1: -7.0 },
        // near side of the main street
        Rect { x0: STREET_MIN_X, x1: x0 - CROSS_HALF_W, z0: 7.0, z1: 12.0 },
        Rect { x0: x0 + CROSS_HALF_W, x1: STREET_MAX_X, z0: 7.0, z1: 12.0 },
        // pavements of the cross street, far of the main street
        Rect { x0: x0 - 8.0, x1: x0 - CROSS_HALF_W, z0: CROSS_Z0, z1: -12.0 },
        Rect { x0: x0 + CROSS_HALF_W, x1: x0 + 8.0, z0: CROSS_Z0, z1: -12.0 },
    ];

    // --- buildings ------------------------------------------------------------
    let front_segments = [
        (ROW_MIN_X, x0 - CROSS_CLEARANCE),
        (x0 + CROSS_CLEARANCE, ROW_MAX_X),
    ];
    let target_w = rng_range(&mut rng, 16.0, 20.0);
    let mut front = gen_row(
        &mut rng,
        &front_segments,
        FRONT_FACADE_Z,
        RowSpec { width: (10.0, 24.0), depth: (12.0, 18.0), height: (9.0, 46.0) },
        target_w,
        0,
    );
    let backdrop = gen_row(
        &mut rng,
        &front_segments,
        BACKDROP_FACADE_Z,
        RowSpec { width: (16.0, 34.0), depth: (14.0, 24.0), height: (30.0, 70.0) },
        target_w + 4.0,
        front.len() as u32,
    );

    // --- neon signs (street-front row only) -----------------------------------
    let signs = gen_signs(&mut rng, &front);
    // A building that carries a rooftop sign shows a billboard frame.
    for sign in &signs {
        if sign.kind == SIGN_ROOFTOP
            && let Some(b) = front.iter_mut().find(|b| b.id == sign.building_id)
            && b.roof_kind != ROOF_BILLBOARD_FRAME
        {
            b.roof_kind = ROOF_BILLBOARD_FRAME;
            b.roof_x = sign.x;
            b.roof_z = sign.z;
        }
    }
    front.extend(backdrop);

    // --- street lamps ----------------------------------------------------------
    let lamps = gen_lamps(&mut rng, x0);

    // --- street furniture ------------------------------------------------------
    let props = gen_props(&mut rng, x0, &front, &lamps);

    Layout {
        seed,
        bounds: Bounds { min_x: STREET_MIN_X, max_x: STREET_MAX_X, min_z: STREET_MIN_Z, max_z: STREET_MAX_Z },
        road: Road { main, cross, intersection, lanes, crosswalks, stop_lines },
        canal: Canal {
            x0: STREET_MIN_X,
            x1: STREET_MAX_X,
            z0: CANAL_Z0,
            z1: CANAL_Z1,
            water_y: CANAL_WATER_Y,
            quay_y: QUAY_Y,
        },
        bridges: vec![Bridge {
            x0: x0 - BRIDGE_HALF_W,
            x1: x0 + BRIDGE_HALF_W,
            z0: CANAL_Z0,
            z1: CANAL_Z1,
            deck_y: 0.0,
        }],
        sidewalks,
        buildings: front,
        signs,
        lamps,
        traffic_lights,
        props,
    }
}

/// Position of the cross street: `|X0| ∈ [18, 60]`, snapped to half metres.
fn cross_street_x(rng: &mut Rng) -> f32 {
    let mag = rng_range(rng, 18.0, 60.0);
    let signed = if rng.chance(0.5) { mag } else { -mag };
    (signed * 2.0).round() / 2.0
}

/// Size ranges of one building row.
#[derive(Clone, Copy)]
struct RowSpec {
    /// Width along the street (local X).
    width: (f32, f32),
    /// Depth behind the facade (local Z).
    depth: (f32, f32),
    /// Height of the facade.
    height: (f32, f32),
}

/// One row of buildings whose facade sits exactly on `facade_z`.
///
/// The row is built from the given x segments (the cross street cuts the row
/// into two pieces). Neighbouring buildings never overlap: the segment length
/// is split into widths and gaps that add up exactly.
fn gen_row(
    rng: &mut Rng,
    segments: &[(f32, f32)],
    facade_z: f32,
    spec: RowSpec,
    target_w: f32,
    id_start: u32,
) -> Vec<Building> {
    let mut out: Vec<Building> = Vec::new();
    let mut next_id = id_start;
    let mid_h = (spec.height.0 + spec.height.1) * 0.5;
    for &(seg_lo, seg_hi) in segments {
        let len = seg_hi - seg_lo;
        if len < 12.0 {
            continue;
        }
        let n = building_count(len, target_w);
        // Gaps between the neighbours eat a part of the segment.
        let gap_budget = (1.5 * (n as f32 - 1.0)).min((len - spec.width.0 * n as f32).max(0.0));
        let widths = split_lengths(rng, n, len - gap_budget, spec.width.0, spec.width.1);
        let used: f32 = widths.iter().sum();
        let gaps = split_gaps(rng, n.saturating_sub(1), (len - used).max(0.0), 1.5);
        let mut cursor = seg_lo;
        for i in 0..n {
            let w = widths[i];
            let d = rng_range(rng, spec.depth.0, spec.depth.1);
            // Every fourth building is a tower, the rest stay lower.
            let h = if rng.chance(0.25) {
                rng_range(rng, mid_h, spec.height.1)
            } else {
                rng_range(rng, spec.height.0, mid_h)
            };
            let x = cursor + w * 0.5;
            cursor += w;
            if i + 1 < n {
                cursor += gaps[i];
            }
            let z = facade_z - d * 0.5;
            let (cols, rows) = window_grid(w, h);
            let roof_kind = if rng.chance(0.4) {
                ROOF_FLAT
            } else if rng.chance(0.5) {
                ROOF_TANK
            } else {
                ROOF_ANTENNA
            };
            out.push(Building {
                id: next_id,
                x,
                z,
                w,
                d,
                h,
                rot_y: 0.0,
                style: rng.range_u32(0, 4),
                tint: rng.range_u32(0, 6),
                window_cols: cols,
                window_rows: rows,
                seed: rng.next_u32(),
                roof_kind,
                roof_x: x + rng_range(rng, -w * 0.25, w * 0.25),
                roof_z: z + rng_range(rng, -d * 0.25, d * 0.25),
            });
            next_id += 1;
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Neon signs
// ---------------------------------------------------------------------------

/// A rectangle in the facade plane, used for the sign overlap test.
#[derive(Clone, Copy)]
struct FacadeRect {
    x0: f32,
    x1: f32,
    y0: f32,
    y1: f32,
}

/// Do two facade rectangles overlap? Touching edges do not count.
fn rects_overlap(a: &FacadeRect, b: &FacadeRect) -> bool {
    a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
}

/// A sign candidate: its world position plus the rectangle it occupies.
struct SignShape {
    x: f32,
    y: f32,
    z: f32,
    w: f32,
    h: f32,
    rect: FacadeRect,
}

/// Try to place a horizontal sign on the facade of `b`.
fn try_horizontal(rng: &mut Rng, b: &Building, taken: &[FacadeRect]) -> Option<SignShape> {
    let max_w = (b.w - 1.0).max(1.5);
    if max_w < 2.0 || b.h < 5.0 {
        return None;
    }
    let w = rng_range(rng, 4.0, 12.0).min(max_w);
    let h = rng_range(rng, 1.4, 2.6);
    let y_lo = 3.5;
    let y_hi = (b.h - 2.0).min(12.0);
    if y_hi < y_lo {
        return None;
    }
    let z = FRONT_FACADE_Z + 0.25;
    let half = w * 0.5;
    let x_lo = b.x - b.w * 0.5 + 0.25 + half;
    let x_hi = b.x + b.w * 0.5 - 0.25 - half;
    if x_hi < x_lo {
        return None;
    }
    for _ in 0..6 {
        let y = rng_range(rng, y_lo, y_hi);
        for _ in 0..6 {
            let x = rng_range(rng, x_lo, x_hi);
            let rect = FacadeRect { x0: x - half, x1: x + half, y0: y - h * 0.5, y1: y + h * 0.5 };
            if !taken.iter().any(|t| rects_overlap(t, &rect)) {
                return Some(SignShape { x, y, z, w, h, rect });
            }
        }
    }
    None
}

/// Try to place a vertical sign (stacked characters) on the facade of `b`.
fn try_vertical(rng: &mut Rng, b: &Building, taken: &[FacadeRect]) -> Option<SignShape> {
    let h_max = (b.h - 4.0).min(14.0);
    if h_max < 5.0 {
        return None;
    }
    let w = rng_range(rng, 1.2, 2.0);
    let h = rng_range(rng, 5.0, h_max);
    let bottom_lo = 3.0;
    let bottom_hi = (b.h - h - 1.0).min(8.0);
    if bottom_hi < bottom_lo {
        return None;
    }
    let bottom = rng_range(rng, bottom_lo, bottom_hi);
    let y = bottom + h * 0.5;
    let z = FRONT_FACADE_Z + 0.45;
    let half = w * 0.5;
    let x_lo = b.x - b.w * 0.5 + 0.25 + half;
    let x_hi = b.x + b.w * 0.5 - 0.25 - half;
    if x_hi < x_lo {
        return None;
    }
    for _ in 0..6 {
        for _ in 0..6 {
            let x = rng_range(rng, x_lo, x_hi);
            let rect = FacadeRect { x0: x - half, x1: x + half, y0: y - h * 0.5, y1: y + h * 0.5 };
            if !taken.iter().any(|t| rects_overlap(t, &rect)) {
                return Some(SignShape { x, y, z, w, h, rect });
            }
        }
    }
    None
}

/// Try to place a rooftop sign on top of `b` (only on tall enough buildings).
fn try_rooftop(rng: &mut Rng, b: &Building, taken: &[FacadeRect]) -> Option<SignShape> {
    if b.h < 14.0 {
        return None;
    }
    let max_w = (b.w - 1.0).max(4.0);
    let w = rng_range(rng, 6.0, 14.0).min(max_w);
    let h = rng_range(rng, 2.5, 4.5);
    let y = b.h + 1.2 + h * 0.5;
    let z = FRONT_FACADE_Z - 1.0;
    let half = w * 0.5;
    let x_lo = b.x - b.w * 0.5 + 0.4 + half;
    let x_hi = b.x + b.w * 0.5 - 0.4 - half;
    if x_hi < x_lo {
        return None;
    }
    let x = rng_range(rng, x_lo, x_hi);
    let rect = FacadeRect { x0: x - half, x1: x + half, y0: y - h * 0.5, y1: y + h * 0.5 };
    if taken.iter().any(|t| rects_overlap(t, &rect)) {
        return None;
    }
    Some(SignShape { x, y, z, w, h, rect })
}

/// Pick the kind of the next sign: ~45 % horizontal, ~30 % vertical,
/// ~25 % rooftop.
///
/// A roof carries a single billboard frame, so the rooftop chance drops once
/// a building has one. Buildings that are too low never get a rooftop sign.
fn pick_sign_kind(rng: &mut Rng, can_rooftop: bool, has_rooftop: bool, first: bool) -> u32 {
    if !can_rooftop || has_rooftop {
        // Horizontal and vertical only.
        return if rng.chance(0.6) { SIGN_HORIZONTAL } else { SIGN_VERTICAL };
    }
    // The first sign of a facade uses the plain mix, the following ones favour
    // the roof a little more (the facade runs out of space quickly).
    let rooftop = if first { 0.25 } else { 0.45 };
    let r = rng.next_f32();
    if r < rooftop {
        SIGN_ROOFTOP
    } else if r < rooftop + (1.0 - rooftop) * 0.6 {
        SIGN_HORIZONTAL
    } else {
        SIGN_VERTICAL
    }
}

/// Neon text for a sign. Signs with `style == 2` are often pure shapes.
fn sign_text(rng: &mut Rng, kind: u32, style: u32) -> String {
    if style == 2 && rng.chance(0.7) {
        return String::new();
    }
    let cn = rng.pick(&CN_WORDS).to_string();
    let en = rng.pick(&EN_WORDS).to_string();
    match kind {
        SIGN_ROOFTOP => {
            if rng.chance(0.55) {
                cn
            } else {
                en
            }
        }
        SIGN_VERTICAL => {
            // Stacked characters: keep it short.
            if rng.chance(0.6) {
                cn
            } else {
                en
            }
        }
        _ => {
            // Horizontal sign: a word, or a short word pair.
            match rng.range_u32(0, 10) {
                0..=4 => cn,
                5..=6 => {
                    let second = rng.pick(&CN_WORDS);
                    if cn.chars().count() + second.chars().count() <= 6 {
                        format!("{}{}", cn, second)
                    } else {
                        cn
                    }
                }
                _ => en,
            }
        }
    }
}

/// Build the neon signs of the street-front row.
fn gen_signs(rng: &mut Rng, front: &[Building]) -> Vec<Sign> {
    let n = front.len();
    if n == 0 {
        return Vec::new();
    }
    // --- how many signs per building -------------------------------------
    let max_total = 3 * n;
    let mut target = rng.range_u32(26, 41) as usize;
    if target + 2 > max_total {
        target = max_total.saturating_sub(2);
    }
    if target < 24 {
        target = 24;
    }
    if target > max_total {
        target = max_total;
    }
    let mut counts = vec![1usize; n];
    let mut remaining = target.saturating_sub(n);
    while remaining > 0 {
        let eligible: Vec<usize> =
            counts.iter().enumerate().filter(|(_, c)| **c < 3).map(|(i, _)| i).collect();
        if eligible.is_empty() {
            break;
        }
        let pick = eligible[rng.range_u32(0, eligible.len() as u32) as usize];
        counts[pick] += 1;
        remaining -= 1;
    }
    // A few facades stay blank, their signs move to a neighbour.
    let mut freed = 0usize;
    for _ in 0..rng.range_u32(0, 3) {
        let eligible: Vec<usize> =
            counts.iter().enumerate().filter(|(_, c)| **c > 0).map(|(i, _)| i).collect();
        if eligible.is_empty() {
            break;
        }
        let pick = eligible[rng.range_u32(0, eligible.len() as u32) as usize];
        counts[pick] -= 1;
        freed += 1;
    }
    for _ in 0..freed {
        let eligible: Vec<usize> =
            counts.iter().enumerate().filter(|(_, c)| **c < 3).map(|(i, _)| i).collect();
        if eligible.is_empty() {
            break;
        }
        let pick = eligible[rng.range_u32(0, eligible.len() as u32) as usize];
        counts[pick] += 1;
    }

    // --- place them ---------------------------------------------------------
    let mut signs: Vec<Sign> = Vec::new();
    let mut taken: Vec<Vec<FacadeRect>> = vec![Vec::new(); n];
    let mut has_rooftop = vec![false; n];
    for (bi, b) in front.iter().enumerate() {
        let want = counts[bi];
        let mut made = 0usize;
        let mut guard = 0;
        while made < want && guard < want * 8 + 12 {
            guard += 1;
            // The preferred kind comes first, the other ones are the fallback
            // (a low building cannot host a rooftop sign, for example).
            let preferred = pick_sign_kind(rng, b.h >= 14.0, has_rooftop[bi], made == 0);
            let mut kinds = vec![preferred];
            for k in [SIGN_HORIZONTAL, SIGN_VERTICAL, SIGN_ROOFTOP] {
                if k != preferred {
                    kinds.push(k);
                }
            }
            // A roof carries a single billboard frame.
            let kinds: Vec<u32> =
                kinds.into_iter().filter(|k| *k != SIGN_ROOFTOP || !has_rooftop[bi]).collect();
            let mut placed: Option<(u32, SignShape)> = None;
            for kind in kinds {
                let shape = match kind {
                    SIGN_HORIZONTAL => try_horizontal(rng, b, &taken[bi]),
                    SIGN_VERTICAL => try_vertical(rng, b, &taken[bi]),
                    _ => try_rooftop(rng, b, &taken[bi]),
                };
                if let Some(shape) = shape {
                    placed = Some((kind, shape));
                    break;
                }
            }
            let Some((kind, shape)) = placed else { continue };
            let style = rng.range_u32(0, 4);
            let text = sign_text(rng, kind, style);
            let flicker = if rng.chance(0.18) {
                rng_range(rng, 0.55, 1.0)
            } else {
                rng_range(rng, 0.0, 0.3)
            };
            taken[bi].push(shape.rect);
            if kind == SIGN_ROOFTOP {
                has_rooftop[bi] = true;
            }
            signs.push(Sign {
                id: signs.len() as u32,
                kind,
                x: shape.x,
                y: shape.y,
                z: shape.z,
                w: shape.w,
                h: shape.h,
                rot_y: b.rot_y,
                color_index: rng.range_u32(0, 6),
                text,
                style,
                building_id: b.id,
                flicker,
            });
            made += 1;
        }
    }
    signs
}

// ---------------------------------------------------------------------------
// Street lamps
// ---------------------------------------------------------------------------

/// Street lamps on both pavements, arms pointing at the carriageway.
fn gen_lamps(rng: &mut Rng, x0: f32) -> Vec<Lamp> {
    let mut lamps: Vec<Lamp> = Vec::new();
    // (z, arm direction towards the road)
    for (z, arm_z) in [(LAMP_NEAR_Z, -1.0f32), (LAMP_FAR_Z, 1.0f32)] {
        let mut x = ROW_MIN_X + rng_range(rng, 0.0, 6.0);
        while x <= ROW_MAX_X {
            // Leave the junction and its crossings free.
            if (x - x0).abs() > 10.0 {
                lamps.push(Lamp {
                    id: lamps.len() as u32,
                    x,
                    z,
                    height: rng_range(rng, 6.5, 7.5),
                    arm_dir_x: 0.0,
                    arm_dir_z: arm_z,
                    arm_len: rng_range(rng, 1.6, 2.2),
                });
            }
            x += rng_range(rng, 20.0, 26.0);
        }
    }
    lamps
}

// ---------------------------------------------------------------------------
// Street furniture
// ---------------------------------------------------------------------------

/// Is the point far enough away from every lamp pole?
fn clear_of_lamps(x: f32, z: f32, lamps: &[Lamp]) -> bool {
    lamps.iter().all(|l| {
        let dx = l.x - x;
        let dz = l.z - z;
        (dx * dx + dz * dz).sqrt() >= LAMP_CLEARANCE
    })
}

/// Minimum free distance (metres) between two props of the same kind.
fn prop_clearance(kind: u32) -> f32 {
    match kind {
        PROP_VENDING => 3.0,
        PROP_TREE => 3.0,
        PROP_KIOSK => 3.0,
        PROP_BENCH => 2.0,
        _ => 1.0,
    }
}

/// Is the point far enough away from the other props of the same kind?
fn clear_of_props(x: f32, z: f32, kind: u32, props: &[Prop]) -> bool {
    let min = prop_clearance(kind);
    props.iter().filter(|p| p.kind == kind).all(|p| {
        let dx = p.x - x;
        let dz = p.z - z;
        (dx * dx + dz * dz).sqrt() >= min
    })
}

/// Pick an x on the near pavement that stays clear of the junction.
fn pavement_x(rng: &mut Rng, x0: f32) -> f32 {
    for _ in 0..8 {
        let x = rng_range(rng, ROW_MIN_X + 2.0, ROW_MAX_X - 2.0);
        if (x - x0).abs() > 9.0 {
            return x;
        }
    }
    // Fall back to the far end of the street.
    if x0 > 0.0 {
        ROW_MIN_X + 4.0
    } else {
        ROW_MAX_X - 4.0
    }
}

/// Candidate position of a piece of street furniture.
fn furniture_candidate(
    rng: &mut Rng,
    kind: u32,
    x0: f32,
    front: &[Building],
) -> (f32, f32, f32) {
    match kind {
        PROP_BENCH => (pavement_x(rng, x0), 10.6, std::f32::consts::PI),
        PROP_TREE => (pavement_x(rng, x0), 9.9, rng_range(rng, 0.0, std::f32::consts::TAU)),
        PROP_BIN => (pavement_x(rng, x0), 10.9, rng_range(rng, 0.0, std::f32::consts::TAU)),
        PROP_HYDRANT => (pavement_x(rng, x0), 11.3, rng_range(rng, 0.0, std::f32::consts::TAU)),
        PROP_BOLLARD => (pavement_x(rng, x0), 11.5, 0.0),
        PROP_KIOSK => (pavement_x(rng, x0), 10.8, rng_range(rng, 0.0, std::f32::consts::TAU)),
        PROP_CRATE => (pavement_x(rng, x0), 11.2, rng_range(rng, 0.0, std::f32::consts::TAU)),
        PROP_MANHOLE => {
            let x = rng_range(rng, ROW_MIN_X + 4.0, ROW_MAX_X - 4.0);
            (x, rng_range(rng, -5.5, 5.5), 0.0)
        }
        PROP_VENDING => {
            // Against a street-front facade, facing the street.
            if front.is_empty() {
                (pavement_x(rng, x0), -11.4, 0.0)
            } else {
                let b = &front[rng.range_u32(0, front.len() as u32) as usize];
                let limit = (b.w * 0.5 - 1.2).max(0.0);
                let x = b.x + rng_range(rng, -limit, limit);
                (x, -11.4, 0.0)
            }
        }
        _ => (pavement_x(rng, x0), 10.5, 0.0),
    }
}

/// Scale of a piece of street furniture.
fn furniture_scale(rng: &mut Rng, kind: u32) -> f32 {
    match kind {
        PROP_TREE => rng_range(rng, 0.85, 1.3),
        PROP_KIOSK => rng_range(rng, 0.95, 1.15),
        _ => rng_range(rng, 0.9, 1.15),
    }
}

/// Street furniture: lamps are never covered, everything keeps its distance.
fn gen_props(rng: &mut Rng, x0: f32, front: &[Building], lamps: &[Lamp]) -> Vec<Prop> {
    let mut props: Vec<Prop> = Vec::new();
    let target_total = rng.range_u32(46, 70) as usize;
    let furniture_budget = ((target_total as f32) * 0.55).round().max(8.0) as usize;

    for _ in 0..furniture_budget {
        let kind = rng.pick(&FURNITURE_KINDS);
        let mut placed: Option<Prop> = None;
        for _ in 0..10 {
            let (x, z, rot_y) = furniture_candidate(rng, kind, x0, front);
            if !clear_of_lamps(x, z, lamps) {
                continue;
            }
            if !clear_of_props(x, z, kind, &props) {
                continue;
            }
            placed = Some(Prop {
                id: 0,
                kind,
                x,
                y: if kind == PROP_MANHOLE { 0.01 } else { 0.0 },
                z,
                rot_y,
                scale: furniture_scale(rng, kind),
                len: 0.0,
            });
            break;
        }
        if let Some(p) = placed {
            props.push(p);
        }
    }

    // The quay railings fill the rest of the budget: two continuous runs along
    // the canal, interrupted by the bridge.
    let rail_count = target_total.saturating_sub(props.len());
    props.extend(gen_railings(rng, x0, rail_count));

    for (i, p) in props.iter_mut().enumerate() {
        p.id = i as u32;
    }
    props
}

/// Railing segments along both quay edges, skipping the bridge span.
fn gen_railings(rng: &mut Rng, x0: f32, count: usize) -> Vec<Prop> {
    let mut out: Vec<Prop> = Vec::new();
    if count == 0 {
        return out;
    }
    let per_run = count / 2;
    let mut extra = count % 2;
    for run in 0..2 {
        let n = per_run + if run == 0 { extra } else { 0 };
        extra = 0;
        if n == 0 {
            continue;
        }
        let z = if run == 0 { RAIL_FAR_Z } else { RAIL_NEAR_Z };
        let span = n as f32 * RAIL_SEG_LEN;
        // The run is centred on the middle of the street (that is where the
        // camera looks) and leaves room for the bridge gap.
        let mut start = -span * 0.5;
        start = start.max(STREET_MIN_X + 1.0);
        start = start.min(STREET_MAX_X - span - (BRIDGE_HALF_W * 2.0 + 1.0));
        let mut x = start;
        let mut placed = 0usize;
        while placed < n && x + RAIL_SEG_LEN <= STREET_MAX_X {
            let lo = x;
            let hi = x + RAIL_SEG_LEN;
            if hi <= x0 - BRIDGE_HALF_W || lo >= x0 + BRIDGE_HALF_W {
                out.push(Prop {
                    id: 0,
                    kind: PROP_RAILING,
                    x: x + RAIL_SEG_LEN * 0.5,
                    y: 0.0,
                    z,
                    rot_y: 0.0,
                    scale: rng_range(rng, 0.95, 1.05),
                    len: RAIL_SEG_LEN,
                });
                placed += 1;
            }
            x += RAIL_SEG_LEN;
        }
    }
    out
}
