export interface Milestone {
  id: string;
  title: string;
  description?: string;
  startDate: string;
  endDate: string;
  tags: string[];
  statusColor: string;
}

// Project effort sizing — drives both pill height and capacity-slot cost.
// Small = 1, Medium = 2, Large = 3, Full Time = 4 slots (see utils/capacity.ts).
export type ProjectSize = 'full-time' | 'large' | 'medium' | 'small';

// Capacity Scoring Matrix result captured when a project is created/edited via
// the wizard. `scores` is keyed by criterion id (see utils/scoring.ts), each 0–3;
// `total` is their sum (0–21) and classifies the project's size. Optional so
// historic projects (sized manually, pre-matrix) remain valid.
export interface ProjectScoring {
  scores: Record<string, number>;
  total: number;
}

export interface Project {
  id: string;
  title: string;
  owner: string;
  startDate: string;
  endDate: string;
  statusColor: string;
  size: ProjectSize; // Effort size; historic projects default to 'small' on load.
  scoring?: ProjectScoring; // Capacity-matrix answers that derived the size.
  epr?: boolean; // Old EPR flag, read as the EPR tag on load and cleared by the next form save (see utils/projectTags.ts).
  tags?: string[]; // Free-text category labels (see utils/projectTags.ts). Absent = none.
  programme?: string; // The one programme this work reports under (see utils/programmes.ts). Absent = unassigned.
  areaUrl?: string; // https link to the project's area in SharePoint (see utils/projectLinks.ts). Absent = none.
  requestUrl?: string; // https link to the project's request in the SharePoint request log. Absent = none.
  // End date first agreed, kept so later moves show as slip. Stamped when the
  // project is created; projects that predate the field have none.
  baselineEndDate?: string;
  statusSetOn?: string; // ISO date the status was last chosen by a person. Absent = never recorded.
  milestones: Milestone[];
  dependencies?: string[]; // IDs of projects this depends on
}

// Display status of a project — the status-colour slugs plus the derived
// auto-complete state (see App's getProjectDisplayStatus).
export type ProjectStatus =
  | 'discovery'
  | 'initiation'
  | 'ready-to-start'
  | 'on-track'
  | 'at-risk'
  | 'off-track'
  | 'on-hold'
  | 'deferred'
  | 'complete';

// Where a project sits relative to today. A pure date fact, deliberately
// independent of the workflow status: "Current" is about the bar crossing the
// today line, "On Track" is about how the work is going. They AND together, so
// "At Risk AND Current" is a question you can ask.
export type Timeframe = 'current' | 'upcoming' | 'past';

// Active view filters. `search` is transient (typed in the search modal, never
// persisted); the rest are set from the header Filter menu and saved to
// localStorage. An empty array means that dimension isn't filtered.
export interface FilterState {
  search: string;
  owners: string[];
  sizes: ProjectSize[];
  statuses: ProjectStatus[];
  tags: string[];
  timeframes: Timeframe[];
}

export interface TeamMember {
  id: string;
  name: string;
  jobTitle: string;
  nameColor?: string; // Optional custom color for name display
  order?: number; // Explicit ordering for drag-reorder persistence
  left?: boolean; // Has left the team; their lane is kept, greyed, at the bottom.
  capacity?: number; // Slots this person has for project work, 1 to 4. Absent = all four.
}

export interface Waypoint {
  x: number;
  y: number;
}

export type LeaveType = 'annual-leave' | 'training' | 'conference' | 'other';
export type LeaveCoverage = 'quarter' | 'half' | 'full';

export interface LeaveBlock {
  id: string;
  memberId: string;
  startDate: string;
  endDate: string;
  coverage: LeaveCoverage;
  type: LeaveType;
  label?: string;
}

export interface Dependency {
  id: string;
  fromProjectId: string;
  fromMilestoneId?: string;  // If set, dependency starts from this milestone
  toProjectId: string;
  toMilestoneId?: string;    // If set, dependency ends at this milestone
  type: 'finish-to-start' | 'start-to-start' | 'finish-to-finish';
  waypoints?: Waypoint[];    // Custom control points for manual path shaping
}

// Types for dependency creation UI
export interface DependencySource {
  projectId: string;
  milestoneId?: string;
  position: { x: number; y: number };
}

export interface DependencyTarget {
  projectId: string;
  milestoneId?: string;
}

// Undo system types (discriminated unions for type safety)
export type ActionType =
  | 'CREATE_PROJECT'
  | 'UPDATE_PROJECT'
  | 'DELETE_PROJECT'
  | 'CREATE_MILESTONE'
  | 'UPDATE_MILESTONE'
  | 'DELETE_MILESTONE'
  | 'CREATE_MEMBER'
  | 'UPDATE_MEMBER'
  | 'DELETE_MEMBER'
  | 'REORDER_MEMBERS'
  | 'ADD_DEPENDENCY'
  | 'REMOVE_DEPENDENCY'
  | 'CREATE_LEAVE'
  | 'UPDATE_LEAVE'
  | 'DELETE_LEAVE';

// Base undo action interface
interface BaseUndoAction {
  id: string;
  userId: string;
  timestamp: number;
}

// Discriminated union for type-safe undo actions
export type UndoAction =
  | (BaseUndoAction & {
      type: 'CREATE_PROJECT';
      data: Project;
      inverse: { action: 'delete'; data: Project };
    })
  | (BaseUndoAction & {
      type: 'UPDATE_PROJECT';
      // Field-level patches (see utils/objectDiff revertPatch), not whole
      // projects: replaying a whole project would overwrite fields a colleague
      // has changed since.
      data: Pick<Project, 'id'> & Partial<Project>;
      inverse: { action: 'update'; data: Pick<Project, 'id'> & Partial<Project> };
    })
  | (BaseUndoAction & {
      type: 'DELETE_PROJECT';
      data: Project;
      inverse: { action: 'restore'; data: Project; dependencies: Dependency[] };
    })
  | (BaseUndoAction & {
      type: 'CREATE_MILESTONE';
      data: Milestone;
      inverse: { action: 'delete'; data: Milestone };
    })
  | (BaseUndoAction & {
      type: 'UPDATE_MILESTONE';
      data: Milestone;
      inverse: { action: 'update'; data: Milestone };
    })
  | (BaseUndoAction & {
      type: 'DELETE_MILESTONE';
      data: Milestone;
      inverse: { action: 'restore'; data: Milestone };
    })
  | (BaseUndoAction & {
      type: 'CREATE_MEMBER';
      data: TeamMember;
      inverse: { action: 'delete'; data: TeamMember };
    })
  | (BaseUndoAction & {
      type: 'UPDATE_MEMBER';
      data: TeamMember;
      inverse: { action: 'update'; data: TeamMember };
    })
  | (BaseUndoAction & {
      type: 'DELETE_MEMBER';
      data: TeamMember;
      inverse: { action: 'restore'; data: TeamMember };
    })
  | (BaseUndoAction & {
      type: 'REORDER_MEMBERS';
      data: TeamMember[];
      inverse: { action: 'reorder'; data: TeamMember[] };
    })
  | (BaseUndoAction & {
      type: 'ADD_DEPENDENCY';
      data: Dependency;
      inverse: { action: 'delete'; data: Dependency };
    })
  | (BaseUndoAction & {
      type: 'REMOVE_DEPENDENCY';
      data: Dependency;
      inverse: { action: 'restore'; data: Dependency };
    });

export type PeriodMarkerColor = 'grey' | 'yellow' | 'orange' | 'red' | 'green';

export interface PeriodMarker {
  id: string;
  startDate: string;
  endDate: string;
  color: PeriodMarkerColor;
  label?: string;
}

// The board's own rules, editable from the Rules panel. Every field is optional:
// a board that has never opened the panel runs on the defaults in
// utils/boardSettings.ts.
export interface BoardSettings {
  graceDays?: number; // Days past its end date before an unconfirmed project is assumed complete.
  recoveryDays?: number; // Days after a project ends before its owner's slots count as free again.
  programmes?: string[]; // The programmes a project can report under, in display order.
}

export interface RoadmapData {
  projects: Project[];
  teamMembers: TeamMember[];
  dependencies?: Dependency[];
  leaveBlocks?: LeaveBlock[];
  periodMarkers?: PeriodMarker[];
  settings?: BoardSettings;
}

// Clipboard types for copy/paste
export interface ClipboardData {
  type: 'project' | 'milestone';
  data: Project | Milestone;
  copiedAt: number;
}

// Type guards for runtime validation
export function isProject(value: unknown): value is Project {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.title === 'string' &&
    typeof obj.owner === 'string' &&
    typeof obj.startDate === 'string' &&
    typeof obj.endDate === 'string' &&
    typeof obj.statusColor === 'string' &&
    Array.isArray(obj.milestones)
  );
}

// Context menu types
export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  variant?: 'default' | 'danger';
  disabled?: boolean;
  divider?: boolean;
}

export interface ContextMenuPosition {
  x: number;
  y: number;
}
