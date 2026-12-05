//! Integration tests for the traffic module (R2).
//!
//! Only the public API of `neon_street_minimax::traffic` is used. The tests
//! are written against the *contract* invariants of `docs/CONTRACT.md`
//! (lane geometry, stop lines, crosswalks, signal axes) and not against the
//! exact numbers of today's layout generator.

use neon_street_minimax::consts::*;
use neon_street_minimax::layout::{self, Lane, Layout};
use neon_street_minimax::peds::Peds;
use neon_street_minimax::traffic::Traffic;
use neon_street_minimax::weather::EnvState;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn env_with(density: f32, ped_density: f32) -> EnvState {
    EnvState { traffic_density: density, ped_density, ..EnvState::default() }
}

/// Travel direction of a lane (+1 / -1).
fn lane_dir(lane: &Lane) -> f32 {
    if lane.dir >= 0 { 1.0 } else { -1.0 }
}

/// Axis coordinate of the lane entry (the upstream end of the lane).
fn lane_entry(lane: &Lane) -> f32 {
    let lo = lane.start.min(lane.end);
    let hi = lane.start.max(lane.end);
    if lane_dir(lane) > 0.0 { lo } else { hi }
}

/// Lowest / highest axis coordinate of a lane.
fn lane_lo(lane: &Lane) -> f32 {
    lane.start.min(lane.end)
}
fn lane_hi(lane: &Lane) -> f32 {
    lane.start.max(lane.end)
}

/// The stop line of a lane (the one closest to its entry).
fn stop_pos(layout: &Layout, lane: &Lane) -> Option<f32> {
    let entry = lane_entry(lane);
    layout
        .road
        .stop_lines
        .iter()
        .filter(|s| s.lane_id == lane.id)
        .map(|s| s.pos)
        .min_by(|a, b| (a - entry).abs().total_cmp(&(b - entry).abs()))
}

/// Crosswalks a lane runs over: (crosswalk id, entry coordinate along the
/// lane axis).
fn crossings(layout: &Layout, lane: &Lane) -> Vec<(usize, f32)> {
    let dir = lane_dir(lane);
    let mut out = Vec::new();
    for cw in &layout.road.crosswalks {
        // A crosswalk is only crossed by traffic on the other axis.
        if cw.axis == lane.axis {
            continue;
        }
        let (perp0, perp1, near, far) = if lane.axis == AXIS_X {
            (cw.z0, cw.z1, cw.x0, cw.x1)
        } else {
            (cw.x0, cw.x1, cw.z0, cw.z1)
        };
        if !(perp0 <= lane.coord && lane.coord <= perp1) {
            continue;
        }
        let entry = if dir > 0.0 { near } else { far };
        out.push((cw.id as usize, entry));
    }
    out
}

/// A car reconstructed from its flat record.
#[derive(Clone, Copy, Debug)]
struct CarView {
    /// Index of the lane the car belongs to.
    lane: usize,
    /// Distance from the lane entry along the driving direction (m).
    prog: f32,
    /// Perpendicular distance from the lane centre (m).
    offset: f32,
    /// Progress of the front bumper (m).
    front: f32,
    speed: f32,
    length: f32,
    brake: f32,
    axis: u8,
}

/// Rebuild the geometry of a car record.
fn view(layout: &Layout, rec: &[f32]) -> Option<CarView> {
    let x = rec[CAR_X];
    let z = rec[CAR_Z];
    let heading = rec[CAR_HEADING];
    // Heading is a direction angle in the XZ plane: 0 = +X, PI/2 = +Z.
    let axis = if heading.cos().abs() >= heading.sin().abs() { AXIS_X } else { AXIS_Z };
    let perp = if axis == AXIS_X { z } else { x };
    let along = if axis == AXIS_X { x } else { z };

    let mut best: Option<(usize, f32)> = None;
    for (i, lane) in layout.road.lanes.iter().enumerate() {
        if lane.axis != axis {
            continue;
        }
        let d = (lane.coord - perp).abs();
        if best.is_none_or(|(_, bd)| d < bd) {
            best = Some((i, d));
        }
    }
    let (idx, offset) = best?;
    let lane = layout.road.lanes.get(idx)?;
    let dir = lane_dir(lane);
    let prog = (along - lane_entry(lane)) * dir;
    // `prog` already runs along the driving direction, so the front bumper is
    // half a car length further along it - for both travel directions.
    let front = prog + rec[CAR_LENGTH] * 0.5;
    Some(CarView {
        lane: idx,
        prog,
        offset,
        front,
        speed: rec[CAR_SPEED],
        length: rec[CAR_LENGTH],
        brake: rec[CAR_BRAKE],
        axis,
    })
}

/// Flat car records of a traffic simulation.
fn records(traffic: &Traffic) -> Vec<Vec<f32>> {
    let mut out = Vec::new();
    traffic.write_cars(&mut out);
    out.chunks_exact(CAR_STRIDE).map(|c| c.to_vec()).collect()
}

fn all_finite(v: &[f32]) -> bool {
    v.iter().all(|f| f.is_finite())
}

// ---------------------------------------------------------------------------
// signals
// ---------------------------------------------------------------------------

#[test]
fn signal_cycle_advances_and_never_shows_two_greens() {
    let layout = layout::generate(7);
    let mut traffic = Traffic::new(&layout, 7);
    let peds = Peds::new(&layout, 7);
    let env = env_with(0.5, 0.5);

    let mut last = (traffic.signal_state(AXIS_X), traffic.signal_state(AXIS_Z));
    let mut changes = 0;
    let mut both_green = 0;

    for _ in 0..600 {
        traffic.update(0.1, &env, &peds);
        let main = traffic.signal_state(AXIS_X);
        let cross = traffic.signal_state(AXIS_Z);
        if main == SIGNAL_GREEN && cross == SIGNAL_GREEN {
            both_green += 1;
        }
        if (main, cross) != last {
            changes += 1;
            last = (main, cross);
        }
    }

    assert_eq!(both_green, 0, "both axes must never be green at the same time");
    assert!(changes >= 6, "the cycle did not advance ({changes} changes in 60 s)");
}

#[test]
fn signal_states_are_consistent_with_the_cycle() {
    let layout = layout::generate(11);
    let mut traffic = Traffic::new(&layout, 11);
    let peds = Peds::new(&layout, 11);
    let env = env_with(0.5, 0.5);

    for _ in 0..400 {
        traffic.update(0.1, &env, &peds);
        let main = traffic.signal_state(AXIS_X);
        let cross = traffic.signal_state(AXIS_Z);
        assert!(main <= SIGNAL_RED && cross <= SIGNAL_RED);
        // Exactly one axis may be green or yellow at a time.
        assert!(
            !(main != SIGNAL_RED && cross != SIGNAL_RED),
            "main {main} and cross {cross} at the same time"
        );

        // time_to_green must agree with the state.
        if main == SIGNAL_GREEN {
            assert!(traffic.time_to_green(AXIS_X).abs() < 1e-4);
            assert!(traffic.time_to_green(AXIS_Z) > 0.0);
        } else {
            assert!(traffic.time_to_green(AXIS_X) > 0.0);
        }
        if cross == SIGNAL_GREEN {
            assert!(traffic.time_to_green(AXIS_Z).abs() < 1e-4);
        } else {
            assert!(traffic.time_to_green(AXIS_Z) > 0.0);
        }
    }
}

#[test]
fn write_signals_has_one_value_per_light_and_matches_the_axis() {
    let layout = layout::generate(3);
    let mut traffic = Traffic::new(&layout, 3);
    let peds = Peds::new(&layout, 3);
    let env = env_with(0.5, 0.5);

    for _ in 0..50 {
        traffic.update(0.1, &env, &peds);
        let mut out = Vec::new();
        traffic.write_signals(&mut out);
        assert_eq!(out.len(), layout.traffic_lights.len());
        for (i, light) in layout.traffic_lights.iter().enumerate() {
            let expected = traffic.signal_state(light.axis);
            assert_eq!(out[i] as u8, expected, "light {i} has the wrong state");
        }
    }
}

#[test]
fn the_signal_cycle_has_the_documented_duration() {
    let layout = layout::generate(5);
    let mut traffic = Traffic::new(&layout, 5);
    let peds = Peds::new(&layout, 5);
    let env = env_with(0.5, 0.5);

    // Measure how long the main axis stays green.
    let mut green_time = 0.0f32;
    let mut yellow_time = 0.0f32;
    let mut cross_green = 0.0f32;
    for _ in 0..1080 {
        traffic.update(0.1, &env, &peds);
        match traffic.signal_state(AXIS_X) {
            SIGNAL_GREEN => green_time += 0.1,
            SIGNAL_YELLOW => yellow_time += 0.1,
            _ => {}
        }
        if traffic.signal_state(AXIS_Z) == SIGNAL_GREEN {
            cross_green += 0.1;
        }
    }
    assert!((green_time - 44.0).abs() < 0.6, "main green lasted {green_time} s");
    assert!((yellow_time - 10.0).abs() < 0.6, "main yellow lasted {yellow_time} s");
    assert!((cross_green - 32.0).abs() < 0.6, "cross green lasted {cross_green} s");
}

// ---------------------------------------------------------------------------
// spawning
// ---------------------------------------------------------------------------

#[test]
fn cars_appear_when_the_density_is_positive() {
    let layout = layout::generate(21);
    let mut traffic = Traffic::new(&layout, 21);
    let peds = Peds::new(&layout, 21);

    let mut light = Traffic::new(&layout, 21);
    light.update(0.1, &env_with(0.0, 0.0), &peds);
    assert_eq!(light.car_count(), 0, "density 0 must not produce cars");

    for _ in 0..200 {
        traffic.update(0.1, &env_with(0.05, 0.0), &peds);
    }
    let n = traffic.car_count();
    assert!(n > 0, "no cars appeared at density 0.05");
    assert!(n <= MAX_CARS, "too many cars: {n}");

    // A full density must fill the street much more.
    let mut busy = Traffic::new(&layout, 21);
    for _ in 0..600 {
        busy.update(0.1, &env_with(1.0, 0.0), &peds);
    }
    let busy_n = busy.car_count();
    assert!(busy_n > n, "density 1.0 ({busy_n}) should beat density 0.05 ({n})");
    assert!(busy_n <= MAX_CARS, "car count {busy_n} exceeds MAX_CARS");
}

#[test]
fn the_car_count_never_exceeds_max_cars() {
    let layout = layout::generate(33);
    let mut traffic = Traffic::new(&layout, 33);
    let peds = Peds::new(&layout, 33);
    for _ in 0..1500 {
        traffic.update(0.1, &env_with(1.0, 1.0), &peds);
        assert!(traffic.car_count() <= MAX_CARS);
    }
}

// ---------------------------------------------------------------------------
// lane discipline
// ---------------------------------------------------------------------------

#[test]
fn every_car_stays_inside_its_lane() {
    let layout = layout::generate(41);
    let mut traffic = Traffic::new(&layout, 41);
    let peds = Peds::new(&layout, 41);
    let env = env_with(1.0, 0.3);

    let mut checked = 0;
    for _ in 0..900 {
        traffic.update(0.1, &env, &peds);
        for rec in records(&traffic) {
            let v = view(&layout, &rec).expect("a car that does not belong to any lane");
            let lane = &layout.road.lanes[v.lane];
            assert!(
                v.offset < 0.6,
                "car is {:.2} m off the lane centre (lane coord {})",
                v.offset,
                lane.coord
            );
            let along = if v.axis == AXIS_X { rec[CAR_X] } else { rec[CAR_Z] };
            assert!(
                along >= lane_lo(lane) - 0.05 && along <= lane_hi(lane) + 0.05,
                "car at {along} is outside the lane span [{}, {}]",
                lane_lo(lane),
                lane_hi(lane)
            );
            checked += 1;
        }
    }
    assert!(checked > 100, "not enough cars were simulated ({checked})");
}

#[test]
fn cars_in_the_same_lane_never_overlap() {
    let layout = layout::generate(53);
    let mut traffic = Traffic::new(&layout, 53);
    let peds = Peds::new(&layout, 53);
    let env = env_with(1.0, 0.2);

    for _ in 0..1200 {
        traffic.update(0.1, &env, &peds);
        // Group the cars by lane and check the gaps.
        let mut by_lane: Vec<Vec<(f32, f32)>> = vec![Vec::new(); layout.road.lanes.len()];
        for rec in records(&traffic) {
            let Some(v) = view(&layout, &rec) else { continue };
            by_lane[v.lane].push((v.prog, v.length));
        }
        for (li, mut cars) in by_lane.into_iter().enumerate() {
            if cars.len() < 2 {
                continue;
            }
            cars.sort_by(|a, b| a.0.total_cmp(&b.0));
            for pair in cars.windows(2) {
                let (p0, l0) = pair[0];
                let (p1, l1) = pair[1];
                let gap = (p1 - l1 * 0.5) - (p0 + l0 * 0.5);
                assert!(
                    gap >= -0.01,
                    "cars overlap on lane {li} (gap {gap:.3} m)"
                );
            }
        }
    }
}

// ---------------------------------------------------------------------------
// stop lines
// ---------------------------------------------------------------------------

#[test]
fn no_car_crosses_its_stop_line_while_the_light_is_red() {
    let layout = layout::generate(67);
    let mut traffic = Traffic::new(&layout, 67);
    let peds = Peds::new(&layout, 67);
    let env = env_with(1.0, 0.2);

    // Previous frame: (lane index, distance of the front bumper past the stop
    // line). Positive means "past the line".
    let mut prev: Vec<(usize, f32)> = Vec::new();

    for _ in 0..1500 {
        traffic.update(0.1, &env, &peds);
        let main = traffic.signal_state(AXIS_X);
        let cross = traffic.signal_state(AXIS_Z);
        let mut cur: Vec<(usize, f32)> = Vec::new();

        for rec in records(&traffic) {
            let Some(v) = view(&layout, &rec) else { continue };
            let lane = &layout.road.lanes[v.lane];
            let Some(stop) = stop_pos(&layout, lane) else { continue };
            let dir = lane_dir(lane);
            let stop_prog = (stop - lane_entry(lane)) * dir;
            let past = v.front - stop_prog;
            cur.push((v.lane, past));

            if past <= 0.02 {
                continue; // still in front of the line
            }
            // Did this car cross the line during this frame?
            let before = prev
                .iter()
                .filter(|(l, _)| *l == v.lane)
                .map(|(_, p)| *p)
                .filter(|p| (p - past).abs() < 4.0)
                .fold(f32::INFINITY, f32::min);
            if !before.is_finite() {
                continue; // a freshly spawned car
            }
            if before > 0.02 {
                continue; // it was already past the line
            }
            let red = if v.axis == AXIS_X { main == SIGNAL_RED } else { cross == SIGNAL_RED };
            assert!(
                !red,
                "a car crossed its stop line on lane {} while the light was red",
                v.lane
            );
        }
        prev = cur;
    }
}

#[test]
fn cars_queue_up_in_front_of_a_red_light() {
    let layout = layout::generate(71);
    let mut traffic = Traffic::new(&layout, 71);
    let peds = Peds::new(&layout, 71);
    let env = env_with(1.0, 0.0);

    let mut stopped_at_light = 0;
    for _ in 0..1200 {
        traffic.update(0.1, &env, &peds);
        let main = traffic.signal_state(AXIS_X);
        let cross = traffic.signal_state(AXIS_Z);
        for rec in records(&traffic) {
            let Some(v) = view(&layout, &rec) else { continue };
            if v.speed > 0.5 || v.brake < 0.5 {
                continue;
            }
            let lane = &layout.road.lanes[v.lane];
            let Some(stop) = stop_pos(&layout, lane) else { continue };
            let dir = lane_dir(lane);
            let stop_prog = (stop - lane_entry(lane)) * dir;
            // Behind the line, close to it, and the light is red for it.
            let d = stop_prog - v.front;
            if !(0.0..=6.0).contains(&d) {
                continue;
            }
            let red = if v.axis == AXIS_X { main == SIGNAL_RED } else { cross == SIGNAL_RED };
            if red {
                stopped_at_light += 1;
            }
        }
    }
    assert!(
        stopped_at_light > 0,
        "no car ever stopped in front of a red light"
    );
}

// ---------------------------------------------------------------------------
// pedestrians
// ---------------------------------------------------------------------------

#[test]
fn cars_never_enter_a_crosswalk_with_pedestrians() {
    let layout = layout::generate(83);
    let mut traffic = Traffic::new(&layout, 83);
    let mut peds = Peds::new(&layout, 83);
    let env = env_with(0.8, 1.0);

    // Previous frame: (lane index, crosswalk id, progress of the front
    // bumper) so a car can be matched across frames.
    let mut prev: Vec<(usize, usize, f32)> = Vec::new();
    let mut saw_pedestrians = false;
    let mut saw_yield = false;

    for _ in 0..900 {
        // Same order as `World::step`: pedestrians move first so traffic sees
        // this frame's crosswalk occupancy.
        peds.update(0.1, &env, &traffic);
        traffic.update(0.1, &env, &peds);
        let counts = peds.crosswalk_counts();
        if counts.iter().any(|c| *c > 0) {
            saw_pedestrians = true;
        }

        let mut cur: Vec<(usize, usize, f32)> = Vec::new();
        for rec in records(&traffic) {
            let Some(v) = view(&layout, &rec) else { continue };
            let lane = &layout.road.lanes[v.lane];
            for (cw_id, cw_entry) in crossings(&layout, lane) {
                let dir = lane_dir(lane);
                let entry_prog = (cw_entry - lane_entry(lane)) * dir;
                cur.push((v.lane, cw_id, v.front));
                let occupied = counts.get(cw_id).copied().unwrap_or(0) > 0;
                if occupied && v.front <= entry_prog + 0.02 && v.speed < 0.5 {
                    // The car waits in front of the occupied crosswalk.
                    saw_yield = true;
                }
                if v.front <= entry_prog + 0.02 {
                    continue; // has not entered the crosswalk yet
                }
                if !occupied {
                    continue;
                }
                // Did the car enter the crosswalk during this frame?
                let before = prev
                    .iter()
                    .filter(|(l, c, _)| *l == v.lane && *c == cw_id)
                    .map(|(_, _, p)| *p)
                    .filter(|p| (p - v.front).abs() < 4.0)
                    .fold(f32::INFINITY, f32::min);
                if before.is_finite() && before <= entry_prog + 0.02 {
                    panic!("a car entered crosswalk {cw_id} while pedestrians were on it");
                }
            }
        }
        prev = cur;
    }

    // The pedestrian module of this build may be a stub that never reports
    // anybody on a crosswalk; the invariant above is still checked every
    // frame and becomes meaningful as soon as it does.
    if !saw_pedestrians {
        eprintln!("note: the pedestrian module never reported a crosswalk occupant");
    } else {
        assert!(
            saw_yield,
            "pedestrians stood on a crosswalk but no car ever waited for them"
        );
    }
}

// ---------------------------------------------------------------------------
// robustness + determinism
// ---------------------------------------------------------------------------

#[test]
fn zero_and_large_steps_never_panic() {
    let layout = layout::generate(97);
    let mut traffic = Traffic::new(&layout, 97);
    let mut peds = Peds::new(&layout, 97);
    let env = env_with(1.0, 1.0);

    for _ in 0..50 {
        traffic.update(0.0, &env, &peds);
        traffic.update(0.1, &env, &peds);
        peds.update(0.1, &env, &traffic);
    }

    let mut out = Vec::new();
    traffic.write_cars(&mut out);
    assert!(all_finite(&out));
    assert_eq!(out.len(), traffic.car_count() * CAR_STRIDE);
}

#[test]
fn an_empty_layout_is_handled_gracefully() {
    let layout = Layout::default();
    let mut traffic = Traffic::new(&layout, 1);
    let peds = Peds::new(&layout, 1);
    let env = env_with(1.0, 1.0);

    for _ in 0..50 {
        traffic.update(0.1, &env, &peds);
    }
    assert_eq!(traffic.car_count(), 0);

    let mut cars = Vec::new();
    traffic.write_cars(&mut cars);
    assert!(cars.is_empty());
    let mut signals = Vec::new();
    traffic.write_signals(&mut signals);
    assert!(signals.is_empty());
    assert!(traffic.signal_state(AXIS_X) <= SIGNAL_RED);
    assert!(traffic.signal_state(AXIS_Z) <= SIGNAL_RED);
}

#[test]
fn the_same_seed_produces_identical_cars() {
    let layout = layout::generate(101);
    let mut a = Traffic::new(&layout, 4242);
    let mut b = Traffic::new(&layout, 4242);
    let peds = Peds::new(&layout, 4242);
    let env = env_with(0.8, 0.0);

    for _ in 0..500 {
        a.update(0.1, &env, &peds);
        b.update(0.1, &env, &peds);
    }
    let mut ca = Vec::new();
    let mut cb = Vec::new();
    a.write_cars(&mut ca);
    b.write_cars(&mut cb);
    assert_eq!(ca, cb, "two runs with the same seed diverged");
    assert!(!ca.is_empty());
}

#[test]
fn car_records_are_well_formed() {
    let layout = layout::generate(113);
    let mut traffic = Traffic::new(&layout, 113);
    let peds = Peds::new(&layout, 113);
    let env = env_with(1.0, 0.4);

    for _ in 0..400 {
        traffic.update(0.1, &env, &peds);

        let mut out = Vec::new();
        traffic.write_cars(&mut out);
        assert_eq!(out.len(), traffic.car_count() * CAR_STRIDE);
        assert!(all_finite(&out));

        for rec in out.chunks_exact(CAR_STRIDE) {
            assert!(rec[CAR_SPEED] >= 0.0, "negative speed {}", rec[CAR_SPEED]);
            assert!(rec[CAR_SPEED] <= 30.0, "implausible speed {}", rec[CAR_SPEED]);
            let kind = rec[CAR_KIND];
            assert!(kind <= 3.0, "unknown car kind {kind}");
            assert!(rec[CAR_TINT] >= 0.0 && rec[CAR_TINT] <= 5.0);
            assert!(rec[CAR_BRAKE] == 0.0 || rec[CAR_BRAKE] == 1.0);
            let (len, wid, hgt) = match kind as u32 {
                1 => (5.0, 2.0, 2.0),
                2 => (7.5, 2.4, 3.0),
                _ => (4.3, 1.8, 1.4),
            };
            assert!((rec[CAR_LENGTH] - len).abs() < 0.01);
            assert!((rec[CAR_WIDTH] - wid).abs() < 0.01);
            assert!((rec[CAR_HEIGHT] - hgt).abs() < 0.01);
        }
    }
}

#[test]
fn the_heading_matches_the_direction_of_travel() {
    let layout = layout::generate(127);
    let mut traffic = Traffic::new(&layout, 127);
    let peds = Peds::new(&layout, 127);
    let env = env_with(1.0, 0.0);

    for _ in 0..300 {
        traffic.update(0.1, &env, &peds);
        for rec in records(&traffic) {
            let heading = rec[CAR_HEADING];
            let vx = heading.cos();
            let vz = heading.sin();
            assert!(
                (vx.abs() > 0.9 || vz.abs() > 0.9),
                "heading {heading} is not axis aligned"
            );
            // `view` picks the lane from the heading (the axis of travel) and
            // the perpendicular offset.
            let Some(v) = view(&layout, &rec) else { continue };
            let lane = &layout.road.lanes[v.lane];
            let dir = lane_dir(lane);
            if v.axis == AXIS_X {
                assert!(
                    (vx * dir).abs() > 0.9,
                    "a car on lane {} ({}) travels the wrong way",
                    lane.id,
                    lane.coord
                );
                // Right hand traffic: +X traffic uses the lanes with z > 0.
                if dir > 0.0 {
                    assert!(lane.coord > 0.0, "+X traffic must use the z > 0 lanes");
                } else {
                    assert!(lane.coord < 0.0, "-X traffic must use the z < 0 lanes");
                }
            } else {
                assert!(
                    (vz * dir).abs() > 0.9,
                    "a car on lane {} ({}) travels the wrong way",
                    lane.id,
                    lane.coord
                );
                // Right hand traffic: +Z traffic uses the lanes with x < X0,
                // where X0 is the centre of the cross street.
                let x0 = (layout.road.cross.x0 + layout.road.cross.x1) * 0.5;
                if dir > 0.0 {
                    assert!(
                        lane.coord < x0,
                        "+Z traffic must use the x < X0 lanes (lane {}, x = {}, X0 = {})",
                        lane.id,
                        lane.coord,
                        x0
                    );
                } else {
                    assert!(
                        lane.coord > x0,
                        "-Z traffic must use the x > X0 lanes (lane {}, x = {}, X0 = {})",
                        lane.id,
                        lane.coord,
                        x0
                    );
                }
            }
        }
    }
}
