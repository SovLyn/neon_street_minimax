//! Contract tests for the procedural block layout (`src/layout.rs`).
//!
//! Everything asserted here is guaranteed by `docs/CONTRACT.md` §4 plus the
//! geometry rules of §1. The tests only use the public API (`generate`,
//! `Layout::to_json`, `Layout::crosswalk_count`).

use neon_street_minimax::consts::*;
use neon_street_minimax::layout::{generate, Building, Layout, Rect};

/// Seeds checked by the invariant sweep: a dense run plus a few spread out.
fn sweep_seeds() -> Vec<u32> {
    let mut seeds: Vec<u32> = (0..72).collect();
    seeds.extend([1_000, 20_240_917, 0xDEAD_BEEF, 0x8000_0000, u32::MAX - 1, u32::MAX]);
    seeds
}

/// Cross street position derived from the generated geometry.
fn cross_x0(layout: &Layout) -> f32 {
    (layout.road.cross.x0 + layout.road.cross.x1) * 0.5
}

/// World space corners of a building footprint (local +Z is the facade).
fn footprint(b: &Building) -> [(f32, f32); 4] {
    let c = b.rot_y.cos();
    let s = b.rot_y.sin();
    let hw = b.w * 0.5;
    let hd = b.d * 0.5;
    let mut out = [(0.0f32, 0.0f32); 4];
    let mut i = 0;
    for lx in [-hw, hw] {
        for lz in [-hd, hd] {
            out[i] = (b.x + lx * c + lz * s, b.z - lx * s + lz * c);
            i += 1;
        }
    }
    out
}

/// Separating axis test: do the two footprints overlap? (mirrors the TS test)
fn footprints_overlap(a: &Building, b: &Building) -> bool {
    let pa = footprint(a);
    let pb = footprint(b);
    let eps = 1e-4;
    let axes = [
        (a.rot_y.cos(), -a.rot_y.sin()),
        (a.rot_y.sin(), a.rot_y.cos()),
        (b.rot_y.cos(), -b.rot_y.sin()),
        (b.rot_y.sin(), b.rot_y.cos()),
    ];
    for (ax, az) in axes {
        let mut min_a = f32::MAX;
        let mut max_a = f32::MIN;
        let mut min_b = f32::MAX;
        let mut max_b = f32::MIN;
        for (x, z) in pa {
            let p = x * ax + z * az;
            min_a = min_a.min(p);
            max_a = max_a.max(p);
        }
        for (x, z) in pb {
            let p = x * ax + z * az;
            min_b = min_b.min(p);
            max_b = max_b.max(p);
        }
        if max_a <= min_b + eps || max_b <= min_a + eps {
            return false;
        }
    }
    true
}

/// Number of CJK code points in a sign text.
fn cjk_count(text: &str) -> usize {
    text.chars().filter(|c| (*c as u32) > 0x2E80).count()
}

/// Number of non CJK code points in a sign text.
fn latin_count(text: &str) -> usize {
    text.chars().filter(|c| (*c as u32) <= 0x2E80).count()
}

/// Compare a rectangle field by field (`Rect` has no `PartialEq`).
fn assert_rect(rect: &Rect, x0: f32, x1: f32, z0: f32, z1: f32, what: &str) {
    assert!(
        (rect.x0 - x0).abs() < 1e-4
            && (rect.x1 - x1).abs() < 1e-4
            && (rect.z0 - z0).abs() < 1e-4
            && (rect.z1 - z1).abs() < 1e-4,
        "{what}: expected ({x0}, {x1}, {z0}, {z1}), got ({}, {}, {}, {})",
        rect.x0,
        rect.x1,
        rect.z0,
        rect.z1
    );
}

/// Ids must be unique and contiguous, starting at zero.
fn assert_contiguous(ids: &[u32], what: &str) {
    for (i, id) in ids.iter().enumerate() {
        assert_eq!(*id, i as u32, "{what} ids must be contiguous from 0");
    }
}

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------

fn check_bounds_and_roads(layout: &Layout) {
    let b = &layout.bounds;
    assert_eq!((b.min_x, b.max_x, b.min_z, b.max_z), (-130.0, 130.0, -70.0, 46.0));

    let x0 = cross_x0(layout);
    assert!(x0.abs() >= 18.0 && x0.abs() <= 60.0, "cross street |X0| out of range: {x0}");
    assert!((x0 * 2.0 - (x0 * 2.0).round()).abs() < 1e-6, "X0 must be snapped to 0.5 m");

    assert_rect(&layout.road.main, -130.0, 130.0, -7.0, 7.0, "main carriageway");
    assert_rect(&layout.road.cross, x0 - 4.0, x0 + 4.0, -70.0, 44.0, "cross carriageway");
    assert_rect(&layout.road.intersection, x0 - 4.0, x0 + 4.0, -7.0, 7.0, "intersection");

    let c = &layout.canal;
    assert_eq!((c.x0, c.x1, c.z0, c.z1), (-130.0, 130.0, 12.0, 36.0), "canal extent");
    assert!(c.water_y < 0.0, "the canal surface must sit below street level");
    assert!(c.quay_y > c.water_y, "the quay must sit above the water");

    assert_eq!(layout.bridges.len(), 1, "exactly one bridge");
    let bridge = &layout.bridges[0];
    assert_eq!(
        (bridge.x0, bridge.x1, bridge.z0, bridge.z1),
        (x0 - 5.0, x0 + 5.0, 12.0, 36.0),
        "bridge deck"
    );
    assert!((bridge.deck_y - 0.0).abs() < 1e-6, "the bridge deck is flush with the street");
}

fn check_lanes_and_stop_lines(layout: &Layout) {
    let lanes = &layout.road.lanes;
    assert_eq!(lanes.len(), 6, "four main street lanes plus two cross street lanes");
    assert_contiguous(&lanes.iter().map(|l| l.id).collect::<Vec<_>>(), "lane");

    let x0 = cross_x0(layout);
    let main_expected = [
        (5.25f32, 1i8),
        (1.75, 1),
        (-1.75, -1),
        (-5.25, -1),
    ];
    let mut main_lanes = 0;
    let mut cross_lanes = 0;
    for lane in lanes {
        assert!(lane.width > 0.0, "lane width");
        assert!(lane.dir == 1 || lane.dir == -1, "lane direction");
        if lane.axis == AXIS_X {
            main_lanes += 1;
            assert_eq!((lane.start, lane.end), (-130.0, 130.0), "main lane span");
            assert_eq!(lane.width, 3.5, "main lane width");
            assert!(
                main_expected.iter().any(|(c, d)| (*c - lane.coord).abs() < 1e-6 && *d == lane.dir),
                "unexpected main lane at z = {} dir {}", lane.coord, lane.dir
            );
        } else {
            cross_lanes += 1;
            assert_eq!((lane.start, lane.end), (-70.0, 44.0), "cross lane span");
            assert_eq!(lane.width, 3.5, "cross lane width");
            let expected = if lane.dir > 0 { x0 - 2.0 } else { x0 + 2.0 };
            assert!((lane.coord - expected).abs() < 1e-6, "cross lane centre");
        }
    }
    assert_eq!(main_lanes, 4, "four main street lanes");
    assert_eq!(cross_lanes, 2, "two cross street lanes");

    // Every lane owns exactly one stop line, on its approach side.
    let stops = &layout.road.stop_lines;
    assert_contiguous(&stops.iter().map(|s| s.id).collect::<Vec<_>>(), "stop line");
    for lane in lanes {
        let owned: Vec<_> = stops.iter().filter(|s| s.lane_id == lane.id).collect();
        assert_eq!(owned.len(), 1, "lane {} needs exactly one stop line", lane.id);
        let stop = owned[0];
        assert_eq!(stop.axis, lane.axis, "stop line axis");
        assert!((stop.coord - lane.coord).abs() < 1e-6, "stop line centre");
        assert!((stop.width - lane.width).abs() < 1e-6, "stop line width");
        let expected_pos = if lane.axis == AXIS_X {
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
        assert!((stop.pos - expected_pos).abs() < 1e-6, "stop line position");
    }
    for stop in stops {
        assert!(lanes.iter().any(|l| l.id == stop.lane_id), "stop line points at a lane");
    }
}

fn check_crosswalks(layout: &Layout) {
    let x0 = cross_x0(layout);
    let walks = &layout.road.crosswalks;
    assert_contiguous(&walks.iter().map(|c| c.id).collect::<Vec<_>>(), "crosswalk");
    assert_eq!(layout.crosswalk_count(), walks.len(), "crosswalk_count matches the list");

    let over_main: Vec<_> = walks.iter().filter(|c| c.axis == AXIS_Z).collect();
    let over_cross: Vec<_> = walks.iter().filter(|c| c.axis == AXIS_X).collect();
    assert!(over_main.len() >= 2, "at least two crossings of the main street");
    assert!(!over_cross.is_empty(), "at least one crossing of the cross street");

    let left = over_main.iter().find(|c| (c.x0 - (x0 - 8.0)).abs() < 1e-6);
    let right = over_main.iter().find(|c| (c.x0 - (x0 + 5.0)).abs() < 1e-6);
    assert!(left.is_some() && right.is_some(), "crossings on both sides of the junction");
    for c in over_main {
        assert!((c.z0 + 7.0).abs() < 1e-6 && (c.z1 - 7.0).abs() < 1e-6, "crossing spans the street");
        assert!((c.x1 - c.x0 - 3.0).abs() < 1e-6, "crossing is 3 m wide");
    }
    let far = over_cross.iter().find(|c| (c.z0 + 11.0).abs() < 1e-6);
    assert!(far.is_some(), "a crossing of the cross street on the far side");
    for c in over_cross {
        assert!((c.x0 - (x0 - 4.0)).abs() < 1e-6 && (c.x1 - (x0 + 4.0)).abs() < 1e-6);
        assert!(c.z1 - c.z0 >= 2.0, "crossing has a usable length");
    }
}

fn check_traffic_lights(layout: &Layout) {
    let x0 = cross_x0(layout);
    let lights = &layout.traffic_lights;
    assert_contiguous(&lights.iter().map(|t| t.id).collect::<Vec<_>>(), "traffic light");
    assert_eq!(lights.len(), 4, "two signals per axis");
    let half_pi = std::f32::consts::FRAC_PI_2;

    let main: Vec<_> = lights.iter().filter(|t| t.axis == AXIS_X).collect();
    let cross: Vec<_> = lights.iter().filter(|t| t.axis == AXIS_Z).collect();
    assert_eq!(main.len(), 2, "two signals for the main street");
    assert_eq!(cross.len(), 2, "two signals for the cross street");

    let plus_x = main.iter().find(|t| (t.x - (x0 - 9.5)).abs() < 1e-6).expect("+X signal");
    assert!((plus_x.z - 7.6).abs() < 1e-6, "+X signal stands on the near kerb");
    assert!((plus_x.rot_y + half_pi).abs() < 1e-6, "+X signal faces -X");

    let minus_x = main.iter().find(|t| (t.x - (x0 + 9.5)).abs() < 1e-6).expect("-X signal");
    assert!((minus_x.z + 7.6).abs() < 1e-6, "-X signal stands on the far kerb");
    assert!((minus_x.rot_y - half_pi).abs() < 1e-6, "-X signal faces +X");

    let plus_z = cross.iter().find(|t| (t.x - (x0 - 4.6)).abs() < 1e-6).expect("+Z signal");
    assert!((plus_z.z + 12.5).abs() < 1e-6, "+Z signal stands on the far side");
    assert!((plus_z.rot_y - std::f32::consts::PI).abs() < 1e-6, "+Z signal faces -Z");

    let minus_z = cross.iter().find(|t| (t.x - (x0 + 4.6)).abs() < 1e-6).expect("-Z signal");
    assert!((minus_z.z - 12.5).abs() < 1e-6, "-Z signal stands on the near side");
    assert!(minus_z.rot_y.abs() < 1e-6, "-Z signal faces +Z");

    for light in lights {
        assert!((light.y - 5.2).abs() < 0.05, "signal head height");
    }
}

fn check_sidewalks(layout: &Layout) {
    let x0 = cross_x0(layout);
    let walks = &layout.sidewalks;
    let expected = [
        Rect { x0: -130.0, x1: x0 - 4.0, z0: -12.0, z1: -7.0 },
        Rect { x0: x0 + 4.0, x1: 130.0, z0: -12.0, z1: -7.0 },
        Rect { x0: -130.0, x1: x0 - 4.0, z0: 7.0, z1: 12.0 },
        Rect { x0: x0 + 4.0, x1: 130.0, z0: 7.0, z1: 12.0 },
        Rect { x0: x0 - 8.0, x1: x0 - 4.0, z0: -70.0, z1: -12.0 },
        Rect { x0: x0 + 4.0, x1: x0 + 8.0, z0: -70.0, z1: -12.0 },
    ];
    for want in expected {
        assert!(
            walks.iter().any(|w| w.x0 == want.x0 && w.x1 == want.x1 && w.z0 == want.z0 && w.z1 == want.z1),
            "missing sidewalk {want:?}"
        );
    }
}

fn check_buildings(layout: &Layout) {
    let buildings = &layout.buildings;
    assert!(!buildings.is_empty(), "the block has buildings");
    assert_contiguous(&buildings.iter().map(|b| b.id).collect::<Vec<_>>(), "building");

    for (i, a) in buildings.iter().enumerate() {
        assert!(a.w > 0.0 && a.d > 0.0 && a.h > 0.0, "building {} has a size", a.id);
        assert!(a.window_cols >= 1, "building {} has window columns", a.id);
        assert!(a.window_rows >= 1, "building {} has window rows", a.id);
        assert!(a.window_cols == (a.w / 2.4).floor().max(1.0) as u32, "window columns");
        assert!(a.window_rows == (a.h / 3.2).floor().max(1.0) as u32, "window rows");
        assert!(a.style <= 3, "facade style");
        assert!(a.tint <= 5, "facade tint");
        assert!(a.roof_kind <= ROOF_BILLBOARD_FRAME, "roof kind");
        // The roof prop always stands on the roof of its building.
        assert!(
            a.roof_x >= a.x - a.w * 0.5 - 1e-3 && a.roof_x <= a.x + a.w * 0.5 + 1e-3,
            "roof prop inside the footprint"
        );
        assert!(
            a.roof_z >= a.z - a.d * 0.5 - 1e-3 && a.roof_z <= a.z + a.d * 0.5 + 1e-3,
            "roof prop inside the footprint"
        );
        for b in buildings.iter().skip(i + 1) {
            assert!(
                !footprints_overlap(a, b),
                "buildings {} and {} overlap",
                a.id,
                b.id
            );
        }
    }

    // The street-front row sits on the z = -12 facade plane, the skyline row
    // behind it on z = -38.
    let mut front = 0;
    let mut backdrop = 0;
    for b in buildings {
        if (b.rot_y).abs() < 1e-6 && (b.z + b.d * 0.5 + 12.0).abs() < 1e-3 {
            front += 1;
            assert!(b.d >= 12.0 && b.d <= 18.0, "front row depth");
            assert!(b.h >= 9.0 && b.h <= 46.0, "front row height");
            assert!(b.w >= 10.0 && b.w <= 24.0, "front row width");
        } else if (b.z + b.d * 0.5 + 38.0).abs() < 1e-3 {
            backdrop += 1;
            assert!(b.h >= 30.0 && b.h <= 70.0, "skyline row height");
        }
    }
    assert!(front >= 8, "the street front is lined with buildings");
    assert!(backdrop >= 4, "the skyline row adds depth");
}

fn check_signs(layout: &Layout) {
    let signs = &layout.signs;
    assert!((24..=44).contains(&signs.len()), "sign count {} out of range", signs.len());
    assert_contiguous(&signs.iter().map(|s| s.id).collect::<Vec<_>>(), "sign");

    for sign in signs {
        assert!(sign.kind <= SIGN_ROOFTOP, "sign kind");
        assert!(sign.style <= 3, "sign style");
        assert!(sign.color_index <= 5, "sign colour");
        assert!((0.0..=1.0).contains(&sign.flicker), "sign flicker");
        assert!(sign.w > 0.0 && sign.h > 0.0, "sign size");

        let owner = layout
            .buildings
            .iter()
            .find(|b| b.id == sign.building_id)
            .unwrap_or_else(|| panic!("sign {} has no building", sign.id));
        assert!((sign.rot_y - owner.rot_y).abs() < 1e-6, "sign follows its building");
        // The sign always stays on the facade (or on the roof) of its building.
        assert!(
            sign.x + sign.w * 0.5 <= owner.x + owner.w * 0.5 + 1e-3
                && sign.x - sign.w * 0.5 >= owner.x - owner.w * 0.5 - 1e-3,
            "sign {} is wider than its facade",
            sign.id
        );
        match sign.kind {
            SIGN_HORIZONTAL => {
                assert!((sign.z + 11.75).abs() < 1e-3, "horizontal sign on the facade");
                assert!(sign.y - sign.h * 0.5 >= 0.0, "horizontal sign above the pavement");
                assert!(sign.y + sign.h * 0.5 <= owner.h + 1e-3, "horizontal sign on the facade");
                assert!(sign.w >= 3.9 && sign.w <= 12.1, "horizontal sign width");
                assert!(sign.h >= 1.3 && sign.h <= 2.7, "horizontal sign height");
            }
            SIGN_VERTICAL => {
                assert!((sign.z + 11.55).abs() < 1e-3, "vertical sign on the facade");
                assert!(sign.y - sign.h * 0.5 >= 2.9, "vertical sign hangs above head height");
                assert!(sign.y + sign.h * 0.5 <= owner.h + 1e-3, "vertical sign on the facade");
                assert!(sign.w >= 1.1 && sign.w <= 2.1, "vertical sign width");
                assert!(sign.h >= 4.9 && sign.h <= 14.1, "vertical sign height");
            }
            _ => {
                assert!(owner.h >= 14.0, "rooftop signs need a tall building");
                assert!((sign.z + 13.0).abs() < 1e-3, "rooftop sign stands on the roof");
                assert!(
                    (sign.y - (owner.h + 1.2 + sign.h * 0.5)).abs() < 1e-3,
                    "rooftop sign floats above the roof"
                );
                assert!(sign.w >= 5.9 && sign.w <= 14.1, "rooftop sign width");
                assert!(sign.h >= 2.4 && sign.h <= 4.6, "rooftop sign height");
            }
        }

        // The text has to fit the panel.
        if sign.kind == SIGN_VERTICAL {
            assert!(sign.text.chars().count() <= 8, "vertical sign text is too long");
        } else {
            assert!(cjk_count(&sign.text) <= 6, "sign text has too many CJK characters");
            assert!(latin_count(&sign.text) <= 10, "sign text is too long");
        }
    }

    // No two signs overlap.
    for (i, a) in signs.iter().enumerate() {
        for b in signs.iter().skip(i + 1) {
            let overlap_x = a.x - a.w * 0.5 < b.x + b.w * 0.5 - 0.01
                && b.x - b.w * 0.5 < a.x + a.w * 0.5 - 0.01;
            let overlap_y = a.y - a.h * 0.5 < b.y + b.h * 0.5 - 0.01
                && b.y - b.h * 0.5 < a.y + a.h * 0.5 - 0.01;
            assert!(!(overlap_x && overlap_y), "signs {} and {} overlap", a.id, b.id);
        }
    }

    // The skyline row carries no signs.
    for sign in signs {
        let owner = layout.buildings.iter().find(|b| b.id == sign.building_id).unwrap();
        assert!(
            (owner.z + owner.d * 0.5 + 12.0).abs() < 1e-3,
            "only street-front buildings carry signs"
        );
    }
}

fn check_lamps(layout: &Layout) {
    let lamps = &layout.lamps;
    assert!(!lamps.is_empty(), "the street has lamps");
    assert_contiguous(&lamps.iter().map(|l| l.id).collect::<Vec<_>>(), "lamp");
    let x0 = cross_x0(layout);

    for lamp in lamps {
        assert!((lamp.z - 8.6).abs() < 1e-6 || (lamp.z + 8.6).abs() < 1e-6, "lamp on a pavement");
        // The arm always points at the carriageway.
        if lamp.z > 0.0 {
            assert!((lamp.arm_dir_x).abs() < 1e-6 && (lamp.arm_dir_z + 1.0).abs() < 1e-6);
        } else {
            assert!((lamp.arm_dir_x).abs() < 1e-6 && (lamp.arm_dir_z - 1.0).abs() < 1e-6);
        }
        assert!(lamp.height >= 6.5 && lamp.height <= 7.5, "lamp height");
        assert!(lamp.arm_len >= 1.6 && lamp.arm_len <= 2.2, "lamp arm length");
        assert!((lamp.x - x0).abs() > 10.0, "no lamp in front of the junction");
        assert!(lamp.x >= -130.0 && lamp.x <= 130.0, "lamp inside the block");
    }

    // Lamp spacing along each pavement. A lamp that falls into the junction
    // gap is skipped, which leaves a wider gap around the cross street.
    for side in [8.6f32, -8.6f32] {
        let mut xs: Vec<f32> = lamps.iter().filter(|l| (l.z - side).abs() < 1e-6).map(|l| l.x).collect();
        xs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        for pair in xs.windows(2) {
            let gap = pair[1] - pair[0];
            assert!((20.0 - 1e-3..=52.0 + 1e-3).contains(&gap), "lamp spacing {gap}");
            if gap > 26.0 + 1e-3 {
                // The wide gap has to be the skipped lamp in front of the
                // junction.
                assert!(
                    pair[1] > x0 - 10.0 && pair[0] < x0 + 10.0,
                    "lamp spacing {gap} is not explained by the junction"
                );
            }
        }
    }
}

fn check_props(layout: &Layout) {
    let props = &layout.props;
    assert!((40..=70).contains(&props.len()), "prop count {} out of range", props.len());
    assert_contiguous(&props.iter().map(|p| p.id).collect::<Vec<_>>(), "prop");

    let mut railings = 0;
    for prop in props {
        assert!(prop.kind < PROP_KIND_COUNT, "prop kind");
        assert!(prop.scale > 0.0, "prop scale");
        if prop.kind == PROP_RAILING {
            railings += 1;
            assert!((prop.len - 8.0).abs() < 0.01, "railing segment length");
            assert!(prop.rot_y.abs() < 1e-6, "railing runs along the local X axis");
            assert!((prop.z - 11.6).abs() < 1e-6 || (prop.z - 36.4).abs() < 1e-6, "quay edge");
        }
        if prop.kind == PROP_MANHOLE {
            assert!((prop.y - 0.01).abs() < 1e-6, "manhole sits on the road");
        } else {
            assert!(prop.y.abs() < 1e-6, "props stand on the ground");
        }
        // No prop stands in a lamp.
        for lamp in &layout.lamps {
            let dx = lamp.x - prop.x;
            let dz = lamp.z - prop.z;
            assert!(
                (dx * dx + dz * dz).sqrt() >= 1.2,
                "prop {} is too close to lamp {}",
                prop.id,
                lamp.id
            );
        }
    }
    assert!(railings > 0, "the quays have railings");
}

fn check_finite(layout: &Layout) {
    let finite = |v: f32| v.is_finite();
    assert!(finite(layout.bounds.min_x) && finite(layout.bounds.max_x));
    for r in [&layout.road.main, &layout.road.cross, &layout.road.intersection] {
        assert!(finite(r.x0) && finite(r.x1) && finite(r.z0) && finite(r.z1));
    }
    for lane in &layout.road.lanes {
        assert!(finite(lane.coord) && finite(lane.start) && finite(lane.end) && finite(lane.width));
    }
    for walk in &layout.road.crosswalks {
        assert!(finite(walk.x0) && finite(walk.x1) && finite(walk.z0) && finite(walk.z1));
    }
    for stop in &layout.road.stop_lines {
        assert!(finite(stop.pos) && finite(stop.coord) && finite(stop.width));
    }
    for b in &layout.buildings {
        assert!(finite(b.x) && finite(b.z) && finite(b.w) && finite(b.d) && finite(b.h));
        assert!(finite(b.rot_y) && finite(b.roof_x) && finite(b.roof_z));
    }
    for s in &layout.signs {
        assert!(finite(s.x) && finite(s.y) && finite(s.z) && finite(s.w) && finite(s.h));
        assert!(finite(s.rot_y) && finite(s.flicker));
    }
    for l in &layout.lamps {
        assert!(finite(l.x) && finite(l.z) && finite(l.height) && finite(l.arm_len));
        assert!(finite(l.arm_dir_x) && finite(l.arm_dir_z));
    }
    for t in &layout.traffic_lights {
        assert!(finite(t.x) && finite(t.y) && finite(t.z) && finite(t.rot_y));
    }
    for p in &layout.props {
        assert!(finite(p.x) && finite(p.y) && finite(p.z) && finite(p.rot_y));
        assert!(finite(p.scale) && finite(p.len));
    }
}

// ---------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------

#[test]
fn every_seed_satisfies_the_layout_invariants() {
    for seed in sweep_seeds() {
        let layout = generate(seed);
        assert_eq!(layout.seed, seed, "the layout keeps its seed");
        check_bounds_and_roads(&layout);
        check_lanes_and_stop_lines(&layout);
        check_crosswalks(&layout);
        check_traffic_lights(&layout);
        check_sidewalks(&layout);
        check_buildings(&layout);
        check_signs(&layout);
        check_lamps(&layout);
        check_props(&layout);
        check_finite(&layout);
    }
}

#[test]
fn the_same_seed_produces_byte_identical_json() {
    for seed in [0u32, 1, 42, 20_240_917, u32::MAX] {
        let a = generate(seed).to_json();
        let b = generate(seed).to_json();
        assert_eq!(a, b, "seed {seed} must be deterministic");
    }
}

#[test]
fn different_seeds_produce_different_blocks() {
    let a = generate(1).to_json();
    let b = generate(2).to_json();
    assert_ne!(a, b, "two seeds must not produce the same street");

    // A whole spread of seeds: no two of them may collide.
    let mut seen: Vec<String> = Vec::new();
    for seed in 0..40u32 {
        let json = generate(seed).to_json();
        assert!(!seen.contains(&json), "seed {seed} duplicates another street");
        seen.push(json);
    }
}

#[test]
fn extreme_seeds_do_not_panic() {
    for seed in [0u32, 1, u32::MAX, u32::MAX - 1, 0x8000_0000, 0x7FFF_FFFF] {
        let layout = generate(seed);
        assert_eq!(layout.seed, seed);
        assert!(!layout.buildings.is_empty());
        assert!(!layout.signs.is_empty());
        assert!(!layout.props.is_empty());
        let json = layout.to_json();
        assert!(json.len() > 1000, "the layout serialises to a full block");
    }
}

#[test]
fn the_street_varies_with_the_seed() {
    // Cross street position, building count, sign count and sign text all have
    // to react to the seed.
    let mut positions: Vec<f32> = Vec::new();
    let mut building_counts: Vec<usize> = Vec::new();
    let mut sign_texts: Vec<String> = Vec::new();
    for seed in 0..24u32 {
        let layout = generate(seed);
        positions.push(cross_x0(&layout));
        building_counts.push(layout.buildings.len());
        for sign in &layout.signs {
            sign_texts.push(sign.text.clone());
        }
    }
    assert!(positions.windows(2).any(|w| (w[0] - w[1]).abs() > 0.5), "X0 must vary");
    assert!(building_counts.iter().min() != building_counts.iter().max(), "building count must vary");

    let mut unique: Vec<&String> = Vec::new();
    for text in &sign_texts {
        if !text.is_empty() && !unique.contains(&text) {
            unique.push(text);
        }
    }
    assert!(unique.len() >= 12, "the sign vocabulary must vary");
}

#[test]
fn signs_and_props_stay_inside_their_budget() {
    for seed in sweep_seeds() {
        let layout = generate(seed);
        assert!((24..=44).contains(&layout.signs.len()));
        assert!((40..=70).contains(&layout.props.len()));
        // Every sign belongs to a building that exists.
        for sign in &layout.signs {
            assert!(layout.buildings.iter().any(|b| b.id == sign.building_id));
        }
    }
}

#[test]
fn rooftop_signs_turn_the_roof_into_a_billboard_frame() {
    for seed in sweep_seeds() {
        let layout = generate(seed);
        for sign in &layout.signs {
            if sign.kind != SIGN_ROOFTOP {
                continue;
            }
            let owner = layout.buildings.iter().find(|b| b.id == sign.building_id).unwrap();
            assert_eq!(owner.roof_kind, ROOF_BILLBOARD_FRAME, "rooftop sign needs a frame");
            assert!((owner.roof_x - sign.x).abs() < 1e-3, "the frame carries the sign");
        }
    }
}

#[test]
fn the_json_carries_the_expected_shape() {
    let layout = generate(7);
    let json = layout.to_json();
    assert!(json.starts_with('{') && json.ends_with('}'));
    for key in [
        "\"seed\"",
        "\"bounds\"",
        "\"road\"",
        "\"canal\"",
        "\"bridges\"",
        "\"sidewalks\"",
        "\"buildings\"",
        "\"signs\"",
        "\"lamps\"",
        "\"trafficLights\"",
        "\"props\"",
        "\"windowCols\"",
        "\"buildingId\"",
        "\"colorIndex\"",
        "\"armDirX\"",
    ] {
        assert!(json.contains(key), "the layout JSON must contain {key}");
    }
    // camelCase everywhere: no snake_case keys leak out.
    assert!(!json.contains("\"window_cols\""));
    assert!(!json.contains("\"building_id\""));
    assert!(!json.contains("\"traffic_lights\""));
}

#[test]
fn sign_text_is_readable_and_short() {
    for seed in sweep_seeds() {
        let layout = generate(seed);
        for sign in &layout.signs {
            if sign.text.is_empty() {
                // Only shape signs may be empty.
                assert_eq!(sign.style, 2, "an empty sign must be a shape sign");
                continue;
            }
            assert!(!sign.text.is_empty());
            assert!(sign.text.chars().count() <= 10, "sign text {}", sign.text);
        }
    }
}

/// Sanity check that the generator is not accidentally constant.
#[test]
fn buildings_and_signs_are_not_empty() {
    let layout = generate(3);
    assert!(layout.buildings.len() >= 10);
    assert!(layout.signs.len() >= 24);
    assert!(layout.props.len() >= 40);
    assert!(layout.lamps.len() >= 8);
}
