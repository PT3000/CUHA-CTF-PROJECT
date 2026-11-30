"""Experimental client-reported mouse heuristics; these do not identify AI."""
from __future__ import annotations

import math
import os
import statistics


def finite_range(value, minimum, maximum):
    # Check bounds before math.isfinite: JSON integers can be too large to float.
    return type(value) in (int, float) and minimum <= value <= maximum and math.isfinite(value)


class BehaviorChecks:
    def __init__(self):
        self.enabled = os.environ.get("BEHAVIOR_CHECKS", "true").lower() in {"1", "true", "yes"}
        self.teleport_dt = float(os.environ.get("BEHAVIOR_TELEPORT_MAX_DT_MS", "8"))
        self.teleport_fraction = float(os.environ.get("BEHAVIOR_TELEPORT_MIN_DIAGONAL_FRACTION", ".35"))
        self.teleport_speed = float(os.environ.get("BEHAVIOR_TELEPORT_MIN_SPEED", "80"))
        self.uniform_segments = int(os.environ.get("BEHAVIOR_UNIFORM_MIN_SEGMENTS", "16"))
        self.uniform_duration = float(os.environ.get("BEHAVIOR_UNIFORM_MIN_DURATION_MS", "250"))
        self.uniform_distance = float(os.environ.get("BEHAVIOR_UNIFORM_MIN_DISTANCE_PX", "200"))
        self.uniform_cv = float(os.environ.get("BEHAVIOR_UNIFORM_MAX_CV", ".015"))
        self.uniform_gap = float(os.environ.get("BEHAVIOR_UNIFORM_MAX_GAP_MS", "100"))
        self.minimum_time = float(os.environ.get("STAGE3_MIN_SECONDS", "1.0"))
        values = [self.teleport_dt, self.teleport_fraction, self.teleport_speed, self.uniform_duration, self.uniform_distance, self.uniform_cv, self.uniform_gap, self.minimum_time]
        if any(not math.isfinite(value) or value < 0 for value in values) or self.uniform_segments < 2:
            raise ValueError("Behavior thresholds must be finite nonnegative values")

    def inspect(self, interaction):
        """Return a reason or None; malformed telemetry raises ValueError."""
        if interaction is None:
            return None
        if not isinstance(interaction, dict) or not isinstance(interaction.get("mode"), str) or interaction["mode"] not in {"mouse", "touch", "pen", "keyboard"}:
            raise ValueError("Invalid interaction mode")
        points = interaction.get("points", [])
        if not isinstance(points, list) or len(points) > 120:
            raise ValueError("Invalid interaction points")
        viewport = interaction.get("viewport")
        if viewport is None and not points:
            return None
        if not isinstance(viewport, list) or len(viewport) != 2 or not all(finite_range(value, 1, 100000) for value in viewport):
            raise ValueError("Invalid viewport")
        width, height = viewport
        previous_time = -1
        for point in points:
            if not isinstance(point, list) or len(point) != 3:
                raise ValueError("Invalid interaction point")
            x, y, stamp = point
            if not finite_range(x, 0, width) or not finite_range(y, 0, height) or not finite_range(stamp, 0, 86400000) or stamp < previous_time:
                raise ValueError("Interaction point out of bounds")
            previous_time = stamp
        if not self.enabled or interaction["mode"] != "mouse":
            return None
        diagonal = math.hypot(width, height)
        segments = []
        for first, second in zip(points, points[1:]):
            dt = second[2] - first[2]
            distance = math.hypot(second[0] - first[0], second[1] - first[1])
            if dt < 0 or distance == 0:
                continue
            speed = distance / max(1, dt)
            if dt <= self.teleport_dt and distance >= self.teleport_fraction * diagonal and speed >= self.teleport_speed:
                return "teleport"
            if 0 < dt <= self.uniform_gap:
                segments.append((distance, dt, distance / dt))
        if len(segments) >= self.uniform_segments and sum(item[0] for item in segments) >= self.uniform_distance and sum(item[1] for item in segments) >= self.uniform_duration:
            speeds = [item[2] for item in segments]
            if statistics.pstdev(speeds) / statistics.mean(speeds) < self.uniform_cv:
                return "uniform_speed"
        return None
