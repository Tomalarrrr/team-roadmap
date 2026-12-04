import type { PeriodMarker } from '../types';
import { getBarDimensions } from '../utils/dateUtils';
import { MARKER_COLORS } from '../utils/periodMarkerColors';
import styles from './PeriodMarker.module.css';

interface PeriodMarkerLabelsProps {
  markers: PeriodMarker[];
  rowOf: Map<string, number>;
  timelineStart: Date;
  dayWidth: number;
  isLocked: boolean;
  onContextMenu: (e: React.MouseEvent, marker: PeriodMarker) => void;
}

export function PeriodMarkerLabels({
  markers,
  rowOf,
  timelineStart,
  dayWidth,
  isLocked,
  onContextMenu
}: PeriodMarkerLabelsProps) {
  // Each label spans its period in the header band; overlapping periods sit on
  // separate rows (rowOf), so no label covers another.
  const chips = markers
    .filter(m => m.label)
    .map(marker => ({ marker, ...getBarDimensions(marker.startDate, marker.endDate, timelineStart, dayWidth) }));

  return (
    <>
      {chips.map(({ marker, left, width }) => (
        <span
          key={marker.id}
          className={styles.label}
          title={marker.label}
          style={{
            left,
            width: Math.max(width - 2, 12),
            top: `calc(var(--timeline-band-height) + var(--timeline-month-height) + ${2 + (rowOf.get(marker.id) ?? 0) * 20}px)`,
            backgroundColor: MARKER_COLORS[marker.color].bg
          }}
          onContextMenu={(e) => {
            if (isLocked) return;
            e.preventDefault();
            e.stopPropagation();
            onContextMenu(e, marker);
          }}
        >
          <span className={styles.labelText}>{marker.label}</span>
        </span>
      ))}
    </>
  );
}
