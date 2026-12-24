#ifndef SMART_GLOVE_HAPTIC_GUARD_H
#define SMART_GLOVE_HAPTIC_GUARD_H

#include <stdint.h>

// Bench-test limits, not a guarantee of acceptable motor temperature or strength.
static const uint32_t motorRunLimitMs = 1000;
static const uint32_t motorCooldownMs = 2000;

struct MotorState {
  bool on;
  bool tripped;
  uint32_t changedAt;
  constexpr MotorState(bool output = false, bool timeout = false,
                       uint32_t changed = 0)
      : on(output), tripped(timeout), changedAt(changed) {}
};

// A timed-out request must be released and the cooldown must finish before
// another pulse. Unsigned subtraction also works when millis() wraps.
// The pure state transition is constexpr so AVR builds can test its behavior
// with static assertions without requiring a motor or a native host compiler.
constexpr MotorState stepMotor(MotorState state, bool requested, uint32_t now) {
  return state.on && uint32_t(now - state.changedAt) >= motorRunLimitMs
      ? MotorState(false, true, now)
      : !requested
          ? MotorState(false,
                       state.tripped &&
                           uint32_t(now - state.changedAt) < motorCooldownMs,
                       state.on ? now : state.changedAt)
          : state.on || state.tripped ? state : MotorState(true, false, now);
}

#endif
