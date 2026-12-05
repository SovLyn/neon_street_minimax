//! Procedural block layout: the single source of truth for the static scene.
//!
//! The struct definitions in this file are part of the cross-language contract
//! (`docs/CONTRACT.md`, mirrored by `web/src/contract.ts`). Field names are
//! serialised as camelCase JSON. `generate()` is implemented by the layout
//! owner; the version currently in the tree is a small reference stub that is
//! structurally complete but not yet seeded/varied.

use serde::{Deserialize, Serialize};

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

/// Build the block for `seed`. Deterministic: same seed => same layout.
pub fn generate(seed: u32) -> Layout {
    reference_stub(seed)
}

/// Structurally complete, non-varied layout used as a compile-time reference
/// and as a smoke-test fixture. Replaced by the real generator.
fn reference_stub(seed: u32) -> Layout {
    let main = Rect { x0: -130.0, x1: 130.0, z0: -7.0, z1: 7.0 };
    let cross = Rect { x0: -4.0, x1: 4.0, z0: -70.0, z1: 44.0 };
    let intersection = Rect { x0: -4.0, x1: 4.0, z0: -7.0, z1: 7.0 };
    let mut lanes = Vec::new();
    for (i, (coord, dir)) in [(5.25f32, 1i8), (1.75, 1), (-1.75, -1), (-5.25, -1)].iter().enumerate() {
        lanes.push(Lane {
            id: i as u32,
            axis: crate::consts::AXIS_X,
            coord: *coord,
            start: -130.0,
            end: 130.0,
            dir: *dir,
            width: 3.5,
        });
    }
    lanes.push(Lane { id: 4, axis: crate::consts::AXIS_Z, coord: -2.0, start: -70.0, end: 44.0, dir: 1, width: 3.5 });
    lanes.push(Lane { id: 5, axis: crate::consts::AXIS_Z, coord: 2.0, start: -70.0, end: 44.0, dir: -1, width: 3.5 });

    let crosswalks = vec![
        Crosswalk { id: 0, x0: -8.0, x1: -5.0, z0: -7.0, z1: 7.0, axis: crate::consts::AXIS_Z },
        Crosswalk { id: 1, x0: 5.0, x1: 8.0, z0: -7.0, z1: 7.0, axis: crate::consts::AXIS_Z },
        Crosswalk { id: 2, x0: -4.0, x1: 4.0, z0: -11.0, z1: -8.0, axis: crate::consts::AXIS_X },
    ];

    let mut stop_lines = Vec::new();
    for lane in &lanes {
        if lane.axis == crate::consts::AXIS_X {
            let pos = if lane.dir > 0 { -9.5 } else { 9.5 };
            stop_lines.push(StopLine { id: stop_lines.len() as u32, lane_id: lane.id, axis: lane.axis, pos, coord: lane.coord, width: lane.width });
        } else {
            let pos = if lane.dir > 0 { -12.5 } else { 12.5 };
            stop_lines.push(StopLine { id: stop_lines.len() as u32, lane_id: lane.id, axis: lane.axis, pos, coord: lane.coord, width: lane.width });
        }
    }

    let buildings = vec![
        Building { id: 0, x: -30.0, z: -20.0, w: 18.0, d: 16.0, h: 22.0, rot_y: 0.0, style: 0, tint: 0, window_cols: 6, window_rows: 6, seed: 11, roof_kind: crate::consts::ROOF_TANK, roof_x: -33.0, roof_z: -21.0 },
        Building { id: 1, x: 30.0, z: -20.0, w: 20.0, d: 16.0, h: 30.0, rot_y: 0.0, style: 1, tint: 2, window_cols: 7, window_rows: 8, seed: 23, roof_kind: crate::consts::ROOF_ANTENNA, roof_x: 30.0, roof_z: -20.0 },
        Building { id: 2, x: 0.0, z: -20.0, w: 0.0, d: 0.0, h: 0.0, rot_y: 0.0, style: 0, tint: 0, window_cols: 0, window_rows: 0, seed: 0, roof_kind: crate::consts::ROOF_FLAT, roof_x: 0.0, roof_z: 0.0 },
    ];
    let buildings: Vec<Building> = buildings.into_iter().filter(|b| b.w > 0.0).collect();

    let signs = vec![
        Sign { id: 0, kind: crate::consts::SIGN_HORIZONTAL, x: -30.0, y: 6.0, z: -11.8, w: 9.0, h: 2.2, rot_y: 0.0, color_index: 0, text: "霓虹酒吧".to_string(), style: 1, building_id: 0, flicker: 0.1 },
        Sign { id: 1, kind: crate::consts::SIGN_VERTICAL, x: 30.0, y: 12.0, z: -11.5, w: 1.6, h: 8.0, rot_y: 0.0, color_index: 1, text: "HOTEL".to_string(), style: 0, building_id: 1, flicker: 0.4 },
        Sign { id: 2, kind: crate::consts::SIGN_ROOFTOP, x: 30.0, y: 34.0, z: -14.0, w: 12.0, h: 4.0, rot_y: 0.0, color_index: 2, text: "NEON".to_string(), style: 1, building_id: 1, flicker: 0.0 },
    ];

    let mut lamps = Vec::new();
    for (i, x) in [-70.0f32, -35.0, 35.0, 70.0].iter().enumerate() {
        lamps.push(Lamp { id: i as u32, x: *x, z: 8.0, height: 6.5, arm_dir_x: 0.0, arm_dir_z: -1.0, arm_len: 1.8 });
        lamps.push(Lamp { id: (i + 4) as u32, x: *x + 10.0, z: -8.0, height: 6.5, arm_dir_x: 0.0, arm_dir_z: 1.0, arm_len: 1.8 });
    }

    let traffic_lights = vec![
        // main street, +X bound traffic (z > 0 lanes) approaches from -X: faces -X
        TrafficLight { id: 0, x: -9.5, y: 5.2, z: 7.6, rot_y: -std::f32::consts::FRAC_PI_2, axis: crate::consts::AXIS_X },
        // main street, -X bound traffic (z < 0 lanes) approaches from +X: faces +X
        TrafficLight { id: 1, x: 9.5, y: 5.2, z: -7.6, rot_y: std::f32::consts::FRAC_PI_2, axis: crate::consts::AXIS_X },
        // cross street, +Z bound traffic approaches from -Z: faces -Z
        TrafficLight { id: 2, x: -4.6, y: 5.2, z: -12.5, rot_y: std::f32::consts::PI, axis: crate::consts::AXIS_Z },
        // cross street, -Z bound traffic approaches from +Z: faces +Z
        TrafficLight { id: 3, x: 4.6, y: 5.2, z: 12.5, rot_y: 0.0, axis: crate::consts::AXIS_Z },
    ];

    let props = vec![
        Prop { id: 0, kind: crate::consts::PROP_RAILING, x: -45.0, y: 0.0, z: 11.6, rot_y: 0.0, scale: 1.0, len: 10.0 },
        Prop { id: 1, kind: crate::consts::PROP_BENCH, x: -20.0, y: 0.0, z: 10.5, rot_y: std::f32::consts::PI, scale: 1.0, len: 0.0 },
        Prop { id: 2, kind: crate::consts::PROP_VENDING, x: 22.0, y: 0.0, z: -11.0, rot_y: 0.0, scale: 1.0, len: 0.0 },
        Prop { id: 3, kind: crate::consts::PROP_TREE, x: 55.0, y: 0.0, z: 10.0, rot_y: 0.0, scale: 1.0, len: 0.0 },
    ];

    Layout {
        seed,
        bounds: Bounds { min_x: -130.0, max_x: 130.0, min_z: -70.0, max_z: 46.0 },
        road: Road { main, cross, intersection, lanes, crosswalks, stop_lines },
        canal: Canal { x0: -130.0, x1: 130.0, z0: 12.0, z1: 36.0, water_y: -1.6, quay_y: 0.0 },
        bridges: vec![Bridge { x0: -5.0, x1: 5.0, z0: 12.0, z1: 36.0, deck_y: 0.0 }],
        sidewalks: vec![
            Rect { x0: -130.0, x1: -4.0, z0: -12.0, z1: -7.0 },
            Rect { x0: 4.0, x1: 130.0, z0: -12.0, z1: -7.0 },
            Rect { x0: -130.0, x1: -4.0, z0: 7.0, z1: 12.0 },
            Rect { x0: 4.0, x1: 130.0, z0: 7.0, z1: 12.0 },
        ],
        buildings,
        signs,
        lamps,
        traffic_lights,
        props,
    }
}
