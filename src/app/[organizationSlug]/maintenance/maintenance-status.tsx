import type { MaintenanceItem } from "@/modules/maintenance/service";
export default function MaintenanceStatus({
  item,
  historical = false,
}: {
  item: MaintenanceItem;
  historical?: boolean;
}) {
  return (
    <>
      <p>
        <strong>
          {item.archived
            ? "Archived"
            : !item.enabled
              ? "Template disabled"
              : item.paused
                ? "Paused"
                : historical
                  ? "Historical schedule"
                  : item.status}
        </strong>
      </p>
      {item.next_due_usage !== null && (
        <p>
          Next due: {item.next_due_usage} {item.distance_unit} total distance.
          {!historical &&
            item.remainingUsage !== null &&
            ` ${Math.abs(item.remainingUsage)} ${item.distance_unit} ${!historical && item.remainingUsage < 0 ? "overdue" : "remaining"}.`}
          {!historical &&
            item.usage !== null &&
            ` Current total distance: ${!historical && item.usage} ${item.distance_unit}.`}
        </p>
      )}
      {item.next_due_date && (
        <p>
          Next due date: {item.next_due_date}.{" "}
          {!historical &&
            item.remainingDays !== null &&
            `${Math.abs(item.remainingDays)} days ${!historical && item.remainingDays < 0 ? "overdue" : "remaining"}.`}
        </p>
      )}
      {item.observedAt && item.distance_interval !== null && (
        <p>Last mileage reading: {item.observedAt.slice(0, 10)}.</p>
      )}
      {!historical && item.missingUsage && (
        <p role="alert">
          Record mileage to see when distance-based service is due.
        </p>
      )}
    </>
  );
}
