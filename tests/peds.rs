//! Integration tests for the pedestrian module (R3).
//!
//! Only the public API of `neon_street_minimax::peds` is used.  The tests
//! assert the *contract* invariants of `docs/CONTRACT.md` (population,
//! walkable ground, crosswalk bookkeeping, the anti deadlock rule, the
//! record layout) and not the exact geometry of today's layout generator,
//! which is being rewritten in parallel.

use neon_street_minimax::consts::*;
use neon_street_minimax::layout::{self, Layout};
use neon_street_minimax::peds::Peds;
use neon_street_minimax::traffic::Traffic;
use neon_street_minimax::weather::EnvState;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn env_with(ped_density: f32) -> EnvState {
    EnvState { ped_density, ..EnvState::default() }
}

fn env_weather(ped_density: f32, rain: f32, snow: f32) -> EnvState {
    EnvState { ped_density, rain, snow, ..EnvState::default() }
}

/// The traffic axis that is blocked while a pedestrian walks on `cw`.
///
/// A crosswalk with `axis = AXIS_Z` is crossed by the main street traffic
/// (`AXIS_X`) and vice versa.
fn conflicting_axis(cw_axis: u8) -> u8 {
    if cw_axis == AXIS_Z { AXIS_X } else { AXIS_Z }
}

/// Index of a crosswalk inside `Peds::crosswalk_counts()`.
///
/// The traffic module uses the same rule: the crosswalk id when it is a
/// dense range, the position otherwise.
fn count_slot(layout: &Layout, pos: usize) -> usize {
    let n = layout.road.crosswalks.len();
    let id = layout.road.crosswalks.get(pos).map(|c| c.id as usize).unwrap_or(pos);
    if id < n { id } else { pos }
}

/// Flat pedestrian records.
fn records(peds: &Peds) -> Vec<Vec<f32>> {
    let mut out = Vec::new();
    peds.write(&mut out);
    out.chunks_exact(PED_STRIDE).map(|c| c.to_vec()).collect()
}

/// True when the point lies inside the rectangle (inclusive bounds).
fn in_rect(x: f32, z: f32, x0: f32, x1: f32, z0: f32, z1: f32) -> bool {
    let (x0, x1) = (x0.min(x1), x0.max(x1));
    let (z0, z1) = (z0.min(z1), z0.max(z1));
    x >= x0 && x <= x1 && z >= z0 && z <= z1
}

fn on_sidewalk(layout: &Layout, x: f32, z: f32) -> bool {
    layout.sidewalks.iter().any(|r| in_rect(x, z, r.x0, r.x1, r.z0, r.z1))
}

fn on_crosswalk(layout: &Layout, x: f32, z: f32) -> bool {
    layout.road.crosswalks.iter().any(|c| in_rect(x, z, c.x0, c.x1, c.z0, c.z1))
}

/// Index of the crosswalk the point is on (-1 = none).
fn crosswalk_at(layout: &Layout, x: f32, z: f32) -> Option<usize> {
    layout.road.crosswalks.iter().position(|c| in_rect(x, z, c.x0, c.x1, c.z0, c.z1))
}

/// One simulated step of the whole simulation (traffic first, then peds).
fn step(traffic: &mut Traffic, peds: &mut Peds, env: &EnvState, dt: f32) {
    traffic.update(dt, env, peds);
    peds.update(dt, env, traffic);
}

// ---------------------------------------------------------------------------
// population
// ---------------------------------------------------------------------------

#[test]
fn density_zero_means_no_pedestrians() {
    let layout = layout::generate(5);
    let mut traffic = Traffic::new(&layout, 5);
    let mut peds = Peds::new(&layout, 5);
    let env = env_with(0.0);

    for _ in 0..100 {
        step(&mut traffic, &mut peds, &env, 0.05);
    }
    assert_eq!(peds.count(), 0, "density 0 must not produce pedestrians");
    assert!(records(&peds).is_empty());
}

#[test]
fn the_population_tracks_the_density() {
    let layout = layout::generate(7);
    let mut traffic = Traffic::new(&layout, 7);
    let mut peds = Peds::new(&layout, 7);

    let mut previous = 0usize;
    for density in [0.05f32, 0.2, 0.4, 0.6, 0.8, 1.0] {
        let env = env_with(density);
        for _ in 0..30 {
            step(&mut traffic, &mut peds, &env, 0.05);
        }
        let n = peds.count();
        assert!(n <= MAX_PEDS, "density {density} produced {n} pedestrians");
        assert!(n >= previous, "the population shrank when the density grew");
        assert!(n > 0, "density {density} produced nobody");
        previous = n;
    }
    // The full density has to fill the street.
    assert!(previous >= 40, "only {previous} pedestrians at density 1.0");
}

#[test]
fn the_population_never_exceeds_max_peds() {
    let layout = layout::generate(9);
    let mut traffic = Traffic::new(&layout, 9);
    let mut peds = Peds::new(&layout, 9);
    let env = env_with(1.0);

    for _ in 0..400 {
        step(&mut traffic, &mut peds, &env, 0.1);
        assert!(peds.count() <= MAX_PEDS);
    }
    assert!(peds.count() > 0);
}

// ---------------------------------------------------------------------------
// walkable ground
// ---------------------------------------------------------------------------

#[test]
fn tmp_debug_layout() {
    let layout = layout::generate(11);
    for (i, r) in layout.sidewalks.iter().enumerate() {
        println!("sidewalk {i}: x {}..{} z {}..{}", r.x0, r.x1, r.z0, r.z1);
    }
    for c in layout.road.crosswalks.iter() {
        println!("crosswalk {}: axis {} x {}..{} z {}..{}", c.id, c.axis, c.x0, c.x1, c.z0, c.z1);
    }
    println!("main: x {}..{} z {}..{}", layout.road.main.x0, layout.road.main.x1, layout.road.main.z0, layout.road.main.z1);
    println!("cross: x {}..{} z {}..{}", layout.road.cross.x0, layout.road.cross.x1, layout.road.cross.z0, layout.road.cross.z1);
    panic!("dump");
}

#[test]
fn tmp_debug_offsidewalk() {
    let layout = layout::generate(11);
    let mut traffic = Traffic::new(&layout, 11);
    let mut peds = Peds::new(&layout, 11);
    let env = env_with(1.0);
    for i in 0..1200 {
        step(&mut traffic, &mut peds, &env, 0.05);
        for rec in records(&peds) {
            let (x, z) = (rec[PED_X], rec[PED_Z]);
            if !(on_sidewalk(&layout, x, z) || on_crosswalk(&layout, x, z)) {
                panic!(
                    "step {i}: ped at ({x:.4}, {z:.4}) state {} speed {:.3}",
                    rec[PED_STATE],
                    rec[PED_SPEED]
                );
            }
        }
    }
}

#[test]
fn pedestrians_never_leave_the_walkable_ground() {
    let layout = layout::generate(11);
    let mut traffic = Traffic::new(&layout, 11);
    let mut peds = Peds::new(&layout, 11);
    let env = env_with(1.0);

    let mut checked = 0usize;
    for _ in 0..1200 {
        step(&mut traffic, &mut peds, &env, 0.05);
        for rec in records(&peds) {
            let (x, z) = (rec[PED_X], rec[PED_Z]);
            assert!(
                on_sidewalk(&layout, x, z) || on_crosswalk(&layout, x, z),
                "a pedestrian at ({x:.2}, {z:.2}) is neither on a sidewalk nor on a crosswalk"
            );
            checked += 1;
        }
    }
    assert!(checked > 1000, "not enough pedestrians were simulated ({checked})");
}

#[test]
fn pedestrians_never_walk_on_the_roadway_or_in_the_canal() {
    let layout = layout::generate(13);
    let mut traffic = Traffic::new(&layout, 13);
    let mut peds = Peds::new(&layout, 13);
    let env = env_with(0.9);

    for _ in 0..900 {
        step(&mut traffic, &mut peds, &env, 0.05);
        for rec in records(&peds) {
            let (x, z) = (rec[PED_X], rec[PED_Z]);
            if on_crosswalk(&layout, x, z) {
                continue;
            }
            // The main street and the cross street are off limits.
            let main = in_rect(x, z, layout.road.main.x0, layout.road.main.x1, layout.road.main.z0, layout.road.main.z1);
            let cross = in_rect(x, z, layout.road.cross.x0, layout.road.cross.x1, layout.road.cross.z0, layout.road.cross.z1);
            let canal = in_rect(x, z, layout.canal.x0, layout.canal.x1, layout.canal.z0, layout.canal.z1);
            assert!(
                !(main || cross || canal),
                "a pedestrian at ({x:.2}, {z:.2}) is on the road or in the canal"
            );
        }
    }
}

// ---------------------------------------------------------------------------
// crosswalk bookkeeping
// ---------------------------------------------------------------------------

#[test]
fn the_crosswalk_counts_match_the_pedestrian_positions() {
    let layout = layout::generate(17);
    let mut traffic = Traffic::new(&layout, 17);
    let mut peds = Peds::new(&layout, 17);
    let env = env_with(1.0);

    for _ in 0..1200 {
        step(&mut traffic, &mut peds, &env, 0.05);
        let counts = peds.crosswalk_counts();
        assert_eq!(counts.len(), layout.road.crosswalks.len());

        // Count the pedestrians by hand.
        let mut expected = vec![0u16; layout.road.crosswalks.len()];
        for rec in records(&peds) {
            let (x, z) = (rec[PED_X], rec[PED_Z]);
            if let Some(pos) = crosswalk_at(&layout, x, z) {
                let slot = count_slot(&layout, pos);
                if let Some(c) = expected.get_mut(slot) {
                    *c += 1;
                }
            }
        }
        for (i, want) in expected.iter().enumerate() {
            assert_eq!(
                counts.get(i).copied().unwrap_or(0),
                *want,
                "crosswalk {i} reports the wrong number of pedestrians"
            );
        }
    }
}

#[test]
fn no_pedestrian_blocks_a_green_light() {
    // The anti deadlock invariant: a pedestrian may never stand on a
    // crosswalk while the traffic that has to cross it has a green light -
    // otherwise the cars would wait for ever.
    let layout = layout::generate(19);
    let mut traffic = Traffic::new(&layout, 19);
    let mut peds = Peds::new(&layout, 19);
    let env = env_with(1.0);

    for _ in 0..1500 {
        step(&mut traffic, &mut peds, &env, 0.05);
        for rec in records(&peds) {
            let (x, z) = (rec[PED_X], rec[PED_Z]);
            let Some(pos) = crosswalk_at(&layout, x, z) else { continue };
            let cw = &layout.road.crosswalks[pos];
            let axis = conflicting_axis(cw.axis);
            let signal = traffic.signal_state(axis);
            assert_ne!(
                signal,
                SIGNAL_GREEN,
                "a pedestrian is on crosswalk {pos} (axis {}) while the traffic on axis {axis} is green",
                cw.axis
            );
        }
    }
}

#[test]
fn no_pedestrian_ever_stands_still_on_a_crosswalk() {
    let layout = layout::generate(23);
    let mut traffic = Traffic::new(&layout, 23);
    let mut peds = Peds::new(&layout, 23);
    let env = env_with(1.0);

    let mut crossings = 0usize;
    for _ in 0..1200 {
        step(&mut traffic, &mut peds, &env, 0.05);
        for rec in records(&peds) {
            let (x, z) = (rec[PED_X], rec[PED_Z]);
            if !on_crosswalk(&layout, x, z) {
                continue;
            }
            assert!(
                rec[PED_SPEED] > 0.0,
                "a pedestrian at ({x:.2}, {z:.2}) stands still on a crosswalk"
            );
            crossings += 1;
        }
    }
    assert!(crossings > 0, "no pedestrian ever used a crosswalk");
}

#[test]
fn waiting_pedestrians_stay_off_the_crosswalks() {
    let layout = layout::generate(29);
    let mut traffic = Traffic::new(&layout, 29);
    let mut peds = Peds::new(&layout, 29);
    let env = env_with(1.0);

    let mut waits = 0usize;
    for _ in 0..900 {
        step(&mut traffic, &mut peds, &env, 0.05);
        for rec in records(&peds) {
            if rec[PED_STATE] != 1.0 {
                continue;
            }
            let (x, z) = (rec[PED_X], rec[PED_Z]);
            assert!(
                !on_crosswalk(&layout, x, z),
                "a waiting pedestrian at ({x:.2}, {z:.2}) stands on a crosswalk"
            );
            waits += 1;
        }
    }
    assert!(waits > 0, "no pedestrian ever waited for a signal");
}

// ---------------------------------------------------------------------------
// record layout
// ---------------------------------------------------------------------------

#[test]
fn the_pedestrian_records_are_well_formed() {
    let layout = layout::generate(31);
    let mut traffic = Traffic::new(&layout, 31);
    let mut peds = Peds::new(&layout, 31);
    let env = env_with(0.8);

    for _ in 0..300 {
        step(&mut traffic, &mut peds, &env, 0.05);
        let mut out = Vec::new();
        peds.write(&mut out);
        assert_eq!(out.len(), peds.count() * PED_STRIDE);
        for rec in out.chunks_exact(PED_STRIDE) {
            assert!(rec.iter().all(|v| v.is_finite()), "a record has a NaN: {rec:?}");
            assert!((0.0..=3.0).contains(&rec[PED_STATE]), "bad state {}", rec[PED_STATE]);
            assert!(rec[PED_UMBRELLA] == 0.0 || rec[PED_UMBRELLA] == 1.0);
            assert!(
                (SCALE_LO..=SCALE_HI).contains(&rec[PED_SCALE]),
                "bad scale {}",
                rec[PED_SCALE]
            );
            assert!((0.0..=5.0).contains(&rec[PED_TINT]), "bad tint {}", rec[PED_TINT]);
            assert!(rec[PED_RESERVED] == 0.0, "the reserved slot must stay empty");
            assert!((0.0..=std::f32::consts::TAU).contains(&rec[PED_PHASE]));
            if rec[PED_SPEED] > 0.0 {
                assert!(
                    (SPEED_LO..=SPEED_HI).contains(&rec[PED_SPEED]),
                    "implausible walking speed {}",
                    rec[PED_SPEED]
                );
            }
        }
    }
}

/// Lower bound of the contract speed range.
const SPEED_LO: f32 = 1.09;
/// Upper bound of the contract speed range.
const SPEED_HI: f32 = 1.61;
/// Lower bound of the contract scale range.
const SCALE_LO: f32 = 0.89;
/// Upper bound of the contract scale range.
const SCALE_HI: f32 = 1.16;

#[test]
fn the_walk_cycle_phase_advances_while_walking() {
    let layout = layout::generate(37);
    let mut traffic = Traffic::new(&layout, 37);
    let mut peds = Peds::new(&layout, 37);
    let env = env_with(0.8);

    let mut phases: Vec<f32> = Vec::new();
    let mut walking_phase_changed = false;
    let mut waiting_phase_changed = false;

    for _ in 0..400 {
        step(&mut traffic, &mut peds, &env, 0.05);
        for rec in records(&peds) {
            if rec[PED_STATE] == 1.0 || rec[PED_STATE] == 3.0 {
                assert_eq!(rec[PED_PHASE], 0.0, "a standing pedestrian has a walk phase");
            }
            if rec[PED_STATE] == 0.0 && rec[PED_SPEED] > 0.0 {
                let phase = rec[PED_PHASE];
                if let Some(prev) = phases.last() {
                    if (phase - prev).abs() > 1e-5 {
                        walking_phase_changed = true;
                    }
                }
                phases.push(phase);
                if phases.len() > 64 {
                    phases.remove(0);
                }
            }
        }
    }
    assert!(walking_phase_changed, "the walk cycle phase never advanced");
    let _ = waiting_phase_changed;
}

#[test]
fn umbrellas_follow_the_weather() {
    let layout = layout::generate(41);
    let mut traffic = Traffic::new(&layout, 41);
    let mut peds = Peds::new(&layout, 41);

    // Clear night: only the few who always carry one.
    let clear = env_weather(0.6, 0.0, 0.0);
    for _ in 0..60 {
        step(&mut traffic, &mut peds, &clear, 0.05);
    }
    let dry = records(&peds);
    assert!(!dry.is_empty());
    let dry_umbrellas = dry.iter().filter(|r| r[PED_UMBRELLA] == 1.0).count();
    assert!(
        dry_umbrellas < dry.len(),
        "everybody carries an umbrella on a clear night"
    );

    // Rain: everybody.
    let rainy = env_weather(0.6, 0.6, 0.0);
    for _ in 0..30 {
        step(&mut traffic, &mut peds, &rainy, 0.05);
    }
    for rec in records(&peds) {
        assert_eq!(rec[PED_UMBRELLA], 1.0, "no umbrella in the rain");
    }

    // Snow: everybody.
    let snowy = env_weather(0.6, 0.0, 0.6);
    for _ in 0..30 {
        step(&mut traffic, &mut peds, &snowy, 0.05);
    }
    for rec in records(&peds) {
        assert_eq!(rec[PED_UMBRELLA], 1.0, "no umbrella in the snow");
    }
}

// ---------------------------------------------------------------------------
// robustness + determinism
// ---------------------------------------------------------------------------

#[test]
fn zero_and_large_steps_never_panic() {
    let layout = layout::generate(43);
    let mut traffic = Traffic::new(&layout, 43);
    let mut peds = Peds::new(&layout, 43);
    let env = env_with(1.0);

    for _ in 0..50 {
        traffic.update(0.0, &env, &peds);
        peds.update(0.0, &env, &traffic);
        traffic.update(0.1, &env, &peds);
        peds.update(0.1, &env, &traffic);
    }
    let mut out = Vec::new();
    peds.write(&mut out);
    assert!(out.iter().all(|v| v.is_finite()));
}

#[test]
fn an_empty_layout_is_handled_gracefully() {
    let layout = Layout::default();
    let mut traffic = Traffic::new(&layout, 1);
    let mut peds = Peds::new(&layout, 1);
    let env = env_with(1.0);

    for _ in 0..50 {
        step(&mut traffic, &mut peds, &env, 0.1);
    }
    assert_eq!(peds.count(), 0);
    let mut out = Vec::new();
    peds.write(&mut out);
    assert!(out.is_empty());
    assert!(peds.crosswalk_counts().is_empty());
}

#[test]
fn broken_layouts_never_panic() {
    // Zero sized rectangles, a crosswalk with a broken id, ...
    let mut layout = layout::generate(47);
    layout.sidewalks.push(neon_street_minimax::layout::Rect {
        x0: 5.0,
        x1: 5.0,
        z0: 5.0,
        z1: 5.0,
    });
    for cw in layout.road.crosswalks.iter_mut() {
        cw.id = 9999;
    }
    let mut traffic = Traffic::new(&layout, 47);
    let mut peds = Peds::new(&layout, 47);
    let env = env_with(1.0);

    for _ in 0..100 {
        step(&mut traffic, &mut peds, &env, 0.05);
    }
    assert!(peds.count() <= MAX_PEDS);
}

#[test]
fn the_same_seed_produces_identical_pedestrians() {
    let layout = layout::generate(53);
    let mut traffic_a = Traffic::new(&layout, 4242);
    let mut peds_a = Peds::new(&layout, 4242);
    let mut traffic_b = Traffic::new(&layout, 4242);
    let mut peds_b = Peds::new(&layout, 4242);
    let env = env_with(0.7);

    for _ in 0..500 {
        step(&mut traffic_a, &mut peds_a, &env, 0.05);
        step(&mut traffic_b, &mut peds_b, &env, 0.05);
    }
    let mut a = Vec::new();
    let mut b = Vec::new();
    peds_a.write(&mut a);
    peds_b.write(&mut b);
    assert_eq!(a, b, "two runs with the same seed diverged");
    assert!(!a.is_empty());
    assert_eq!(peds_a.crosswalk_counts(), peds_b.crosswalk_counts());
}

#[test]
fn different_seeds_produce_different_pedestrians() {
    let layout = layout::generate(59);
    let mut traffic_a = Traffic::new(&layout, 1);
    let mut peds_a = Peds::new(&layout, 1);
    let mut traffic_b = Traffic::new(&layout, 2);
    let mut peds_b = Peds::new(&layout, 2);
    let env = env_with(0.7);

    for _ in 0..200 {
        step(&mut traffic_a, &mut peds_a, &env, 0.05);
        step(&mut traffic_b, &mut peds_b, &env, 0.05);
    }
    let mut a = Vec::new();
    let mut b = Vec::new();
    peds_a.write(&mut a);
    peds_b.write(&mut b);
    assert_ne!(a, b, "two seeds produced the same pedestrians");
}
