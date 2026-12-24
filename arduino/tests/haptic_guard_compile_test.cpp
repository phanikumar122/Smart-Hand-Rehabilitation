// Compile-time tests execute the production state transition on the AVR
// compiler. No GPIO, simulator or native C++ runtime is required.
#include "../smart_glove/haptic_guard.h"

constexpr MotorState idle;
constexpr MotorState started = stepMotor(idle, true, 10);
static_assert(started.on && !started.tripped && started.changedAt == 10,
              "A fresh request starts a pulse");
static_assert(stepMotor(started, true, 1009).on, "Pulse before the limit");
constexpr MotorState timeout = stepMotor(started, true, 1010);
static_assert(!timeout.on && timeout.tripped && timeout.changedAt == 1010,
              "Pulse must stop at the limit");
static_assert(!stepMotor(timeout, true, 10000).on,
              "A continuous request must never restart after a timeout");
constexpr MotorState releaseEarly = stepMotor(timeout, false, 3009);
static_assert(releaseEarly.tripped, "Cooldown must finish before rearming");
static_assert(!stepMotor(releaseEarly, true, 4000).on,
              "A request renewed before rearming stays locked out");
constexpr MotorState rearmed = stepMotor(timeout, false, 3010);
static_assert(!rearmed.on && !rearmed.tripped, "Release plus cooldown rearms");
static_assert(stepMotor(rearmed, true, 3011).on, "A new pulse can now start");
constexpr MotorState earlyOff = stepMotor(started, false, 20);
static_assert(!earlyOff.on && !earlyOff.tripped, "OFF stops a running pulse");
constexpr MotorState offAtLimit = stepMotor(started, false, 1010);
static_assert(!offAtLimit.on && offAtLimit.tripped,
              "Releasing at the timeout cannot bypass cooldown");
constexpr MotorState nearWrap = stepMotor(idle, true, UINT32_MAX - 499);
static_assert(stepMotor(nearWrap, true, 499).on,
              "Pulse remains on before the limit across millis rollover");
constexpr MotorState wrapTimeout = stepMotor(nearWrap, true, 500);
static_assert(!wrapTimeout.on && wrapTimeout.tripped,
              "Timeout works across millis rollover");
constexpr MotorState cooldownWrap(false, true, UINT32_MAX - 999);
static_assert(stepMotor(cooldownWrap, false, 999).tripped,
              "Cooldown remains active before the rollover boundary");
static_assert(!stepMotor(cooldownWrap, false, 1000).tripped,
              "Cooldown completes across millis rollover");
