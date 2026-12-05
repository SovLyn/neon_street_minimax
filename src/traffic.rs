//! Traffic: lanes, car following, traffic lights, spawn/despawn.
//!
//! Owned by the traffic agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.

use crate::consts::*;
use crate::layout::Layout;
use crate::peds::Peds;
use crate::rng::Rng;
use crate::weather::EnvState;

pub struct Traffic {
    /// Axis of every traffic light in `layout.traffic_lights` order.
    light_axes: Vec<u8>,
    signals: Vec<f32>,
    cars: Vec<f32>,
    rng: Rng,
    phase_time: f32,
    /// 0 = main green, 1 = main yellow, 2 = all red, 3 = cross green,
    /// 4 = cross yellow, 5 = all red.
    phase: u8,
}

const PHASE_DUR: [f32; 6] = [11.0, 2.5, 1.5, 8.0, 2.5, 1.5];

impl Traffic {
    pub fn new(layout: &Layout, seed: u32) -> Self {
        let mut t = Traffic {
            light_axes: layout.traffic_lights.iter().map(|l| l.axis).collect(),
            signals: vec![SIGNAL_RED as f32; layout.traffic_lights.len()],
            cars: Vec::new(),
            rng: Rng::new(seed ^ 0x7AFF_1C),
            phase_time: 0.0,
            phase: 0,
        };
        t.refresh_signals();
        t
    }

    pub fn reset(&mut self, layout: &Layout, seed: u32) {
        *self = Traffic::new(layout, seed);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState, _peds: &Peds) {
        self.phase_time += dt;
        if self.phase_time >= PHASE_DUR[self.phase as usize] {
            self.phase_time = 0.0;
            self.phase = (self.phase + 1) % 6;
        }
        self.refresh_signals();

        // --- stub cars: constant speed along the main street ---
        let want = ((env.traffic_density * 24.0) as usize).min(MAX_CARS);
        let _ = &mut self.rng;
        while self.cars.len() / CAR_STRIDE < want {
            let n = self.cars.len() / CAR_STRIDE;
            self.cars.extend_from_slice(&[
                -90.0 + (n as f32 * 37.0) % 180.0,
                1.75 + ((n % 4) as f32 - 1.5) * 3.5,
                0.0,
                9.0,
                4.2,
                1.8,
                1.4,
                (n % 4) as f32,
                (n % 6) as f32,
                0.0,
            ]);
        }
        self.cars.truncate(want.min(MAX_CARS) * CAR_STRIDE);
        for c in self.cars.chunks_exact_mut(CAR_STRIDE) {
            c[CAR_X] += c[CAR_SPEED] * dt;
            if c[CAR_X] > 95.0 {
                c[CAR_X] = -95.0;
            }
        }
    }

    fn refresh_signals(&mut self) {
        for (i, axis) in self.light_axes.iter().enumerate() {
            self.signals[i] = self.signal_state(*axis) as f32;
        }
    }

    /// Signal state for traffic travelling along `axis`
    /// (`AXIS_X` = main street, `AXIS_Z` = cross street).
    pub fn signal_state(&self, axis: u8) -> u8 {
        match axis {
            AXIS_X => match self.phase {
                0 => SIGNAL_GREEN,
                1 => SIGNAL_YELLOW,
                _ => SIGNAL_RED,
            },
            _ => match self.phase {
                3 => SIGNAL_GREEN,
                4 => SIGNAL_YELLOW,
                _ => SIGNAL_RED,
            },
        }
    }

    /// Seconds until traffic on `axis` gets a green light again.
    pub fn time_to_green(&self, axis: u8) -> f32 {
        let remaining = |phase: u8| (PHASE_DUR[phase as usize] - self.phase_time).max(0.0);
        match (axis, self.phase) {
            (AXIS_X, 0) => 0.0,
            (AXIS_X, 1) => remaining(1) + PHASE_DUR[2] + PHASE_DUR[3] + PHASE_DUR[4] + PHASE_DUR[5],
            (AXIS_X, p) => remaining(p),
            (_, 3) => 0.0,
            (_, 4) => remaining(4) + PHASE_DUR[5] + PHASE_DUR[0] + PHASE_DUR[1] + PHASE_DUR[2],
            (_, p) => remaining(p),
        }
    }

    pub fn write_cars(&self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.cars);
    }

    /// One `SIGNAL_*` value per entry of `layout.traffic_lights`, in order.
    pub fn write_signals(&self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.signals);
    }

    pub fn car_count(&self) -> usize {
        self.cars.len() / CAR_STRIDE
    }
}
