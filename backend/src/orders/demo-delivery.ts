const defaultDurationSeconds = 600;

function durationSeconds(value: string | undefined): number {
  const seconds = Number(value);
  return Number.isInteger(seconds) && seconds > 0 && seconds <= 86_400
    ? seconds
    : defaultDurationSeconds;
}

export function demoDeliverySchedule(
  startedAt: Date,
  preparationSeconds = defaultDurationSeconds,
  transitSeconds = defaultDurationSeconds,
) {
  const dispatched = startedAt.getTime() + preparationSeconds * 1000;
  return {
    demoOutForDeliveryAt: new Date(dispatched),
    demoDeliveredAt: new Date(dispatched + transitSeconds * 1000),
  };
}

export function configuredDemoDeliverySchedule(startedAt: Date) {
  return demoDeliverySchedule(
    startedAt,
    durationSeconds(process.env.DEMO_DELIVERY_PREPARATION_SECONDS),
    durationSeconds(process.env.DEMO_DELIVERY_TRANSIT_SECONDS),
  );
}
