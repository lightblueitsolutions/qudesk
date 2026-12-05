/** The live channels an overview page listens to: the location's front desk and each hall (kinds and ids only). */
export function liveTopics(locationId: string, halls: { hall_id: string }[]): string[] {
  return [`location:${locationId}:frontdesk`, ...halls.map((h) => `hall:${h.hall_id}`)];
}
