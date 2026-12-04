import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { addMonths, addWeeks, format, parseISO, subDays } from 'date-fns';
import { projectSchema, validateForm } from '../utils/validation';
import { STATUS_COLORS, DEFAULT_STATUS_COLOR, normalizeStatusColor, isOnHold } from '../utils/statusColors';
import {
  CAPACITY,
  SIZE_LABELS,
  SIZE_SLOTS,
  capacityByOwner,
  evaluateAssignment,
  isCapacityExempt,
  DEFAULT_SIZE,
  type CapacityItem,
  type CapacityVerdict,
} from '../utils/capacity';
import { SCORING_CRITERIA, classifyScore, totalScore } from '../utils/scoring';
import { addTag, tagsInUse } from '../utils/projectTags';
import { cleanLink } from '../utils/projectLinks';
import { getFYEnd, getFYFromDate } from '../utils/dateUtils';
import { useBoardRules } from '../utils/boardSettings';
import { describeSlip, slipDays } from '../utils/completion';
import type { Milestone, Project, ProjectScoring, ProjectSize, TeamMember } from '../types';
import { DateRangeRail } from './DateRangeRail';
import form from './Form.module.css';
import s from './ProjectWizard.module.css';

// Status order for the picker: pre-delivery lifecycle (Discovery → Initiation →
// Ready to Start), then in-flight health (On Track / At Risk / Off Track), then
// the parked states (On Hold, Deferred), then closed (Complete). Unknown statuses
// fall to the end.
const STATUS_ORDER = ['discovery', 'initiation', 'ready-to-start', 'on-track', 'at-risk', 'off-track', 'on-hold', 'deferred', 'complete'];
const ORDERED_STATUSES = [...STATUS_COLORS].sort(
  (a, b) => ((STATUS_ORDER.indexOf(a.slug) + 1) || 99) - ((STATUS_ORDER.indexOf(b.slug) + 1) || 99),
);

const LINK_ERROR = 'Paste a full link that starts with https://';

// Errors shown under their own field; anything else goes in the banner.
const FIELD_IDS: Record<string, string> = {
  title: 'pw-title',
  owner: 'pw-owner',
  startDate: 'pw-dates',
  endDate: 'pw-dates',
  areaUrl: 'pw-area',
  requestUrl: 'pw-request',
  tags: 'pw-tag',
};

interface ProjectWizardProps {
  initialValues?: Partial<{
    title: string;
    owner: string;
    startDate: string;
    endDate: string;
    statusColor: string;
    size: ProjectSize;
    epr: boolean;
    tags: string[];
    programme: string;
    baselineEndDate: string;
    areaUrl: string;
    requestUrl: string;
  }>;
  initialScoring?: ProjectScoring;
  // Existing milestones are preserved untouched on submit (not edited here).
  initialMilestones?: Milestone[];
  teamMembers?: TeamMember[];
  // All projects on the board — used for the per-member capacity check and
  // for suggesting the tags already in use.
  projects?: Project[];
  // When editing, the project's own id so it isn't counted against its capacity.
  editingProjectId?: string;
  onSubmit: (values: {
    title: string;
    owner: string;
    startDate: string;
    endDate: string;
    statusColor: string;
    size: ProjectSize;
    scoring?: ProjectScoring;
    epr?: boolean;
    tags?: string[];
    programme?: string;
    baselineEndDate?: string;
    areaUrl?: string;
    requestUrl?: string;
    milestones?: Milestone[];
  }) => void | Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
  isEditing?: boolean;
  hideOwner?: boolean;
}

// One-click lengths, measured from the start date. A preset ends the day before
// the next period begins, so "1 month" from 1 April is 1 to 30 April.
const DURATION_PRESETS: { label: string; end: (start: Date) => Date }[] = [
  { label: '2 weeks', end: start => subDays(addWeeks(start, 2), 1) },
  { label: '1 month', end: start => subDays(addMonths(start, 1), 1) },
  { label: '3 months', end: start => subDays(addMonths(start, 3), 1) },
  { label: 'To end of FY', end: start => getFYEnd(getFYFromDate(start)) },
];

/** Pre-fill the per-criterion answers from a saved scoring result. */
function initialScores(scoring?: ProjectScoring): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const c of SCORING_CRITERIA) {
    const v = scoring?.scores?.[c.id];
    out[c.id] = typeof v === 'number' ? v : null;
  }
  return out;
}

/** An outlined field: the label sits on the box's top edge. */
function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className={s.field}>
      <label htmlFor={htmlFor} className={s.notch}>{label}</label>
      {children}
    </div>
  );
}

const Chevron = () => (
  <svg className={s.selectChev} width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * The add/edit project popup: one column, a label beside each field. Editing
 * folds the capacity score to its result; a new project shows the questions,
 * since the score is what sets its size.
 */
export function ProjectWizard({
  initialValues,
  initialScoring,
  initialMilestones,
  teamMembers,
  projects,
  editingProjectId,
  onSubmit,
  onCancel,
  onDelete,
  isEditing = false,
  hideOwner = false,
}: ProjectWizardProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [title, setTitle] = useState(initialValues?.title || '');
  const [owner, setOwner] = useState(initialValues?.owner || '');
  const [startDate, setStartDate] = useState(initialValues?.startDate || '');
  const [endDate, setEndDate] = useState(initialValues?.endDate || '');
  const [statusColor, setStatusColor] = useState(normalizeStatusColor(initialValues?.statusColor || DEFAULT_STATUS_COLOR));
  const [tags, setTags] = useState<string[]>(initialValues?.tags ?? []);
  const [programme, setProgramme] = useState(initialValues?.programme ?? '');
  const [baselineEndDate, setBaselineEndDate] = useState(initialValues?.baselineEndDate);
  const [areaUrl, setAreaUrl] = useState(initialValues?.areaUrl ?? '');
  const [requestUrl, setRequestUrl] = useState(initialValues?.requestUrl ?? '');
  const rules = useBoardRules();
  const [tagDraft, setTagDraft] = useState('');
  const [scores, setScores] = useState<Record<string, number | null>>(() => initialScores(initialScoring));
  const [scoringOpen, setScoringOpen] = useState(!isEditing);
  const [highlightMissing, setHighlightMissing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  // People who can own work: the current team, plus whoever owns this project
  // now even if they have since left or were typed in before owners were a list.
  const ownerOptions = useMemo(() => {
    const names = (teamMembers ?? []).filter(m => !m.left).map(m => m.name);
    const current = initialValues?.owner;
    return current && !names.includes(current) ? [current, ...names] : names;
  }, [teamMembers, initialValues?.owner]);

  // The board's list, plus this project's own programme if it has since been
  // taken off the list, so opening the form never silently drops it.
  const programmeOptions = useMemo(() => {
    const current = initialValues?.programme;
    return current && !rules.programmes.includes(current) ? [current, ...rules.programmes] : rules.programmes;
  }, [rules.programmes, initialValues?.programme]);

  const capacityOf = useMemo(() => capacityByOwner(teamMembers ?? []), [teamMembers]);
  const slip = baselineEndDate && endDate ? slipDays({ endDate, baselineEndDate }) : null;

  const knownTags = useMemo(() => tagsInUse(projects ?? []), [projects]);

  // One box takes both: a name on the board's programme list sets the
  // programme (there is only one), anything else is added as a tag.
  const withTyped = (typed: string) => {
    let nextTags = tags;
    let nextProgramme = programme;
    for (const part of typed.split(',')) {
      const named = programmeOptions.find(p => p.toLowerCase() === part.trim().toLowerCase());
      if (named) nextProgramme = named;
      else nextTags = addTag(nextTags, part, knownTags);
    }
    return { tags: nextTags, programme: nextProgramme };
  };

  const commitTagDraft = () => {
    const next = withTyped(tagDraft);
    setTags(next.tags);
    setProgramme(next.programme);
    setTagDraft('');
  };

  const clearError = (...keys: string[]) => {
    if (keys.some(k => errors[k])) setErrors(p => ({ ...p, ...Object.fromEntries(keys.map(k => [k, ''])) }));
  };

  // ---- Derived scoring state -------------------------------------------------
  const answeredCount = SCORING_CRITERIA.filter(c => scores[c.id] != null).length;
  const allAnswered = answeredCount === SCORING_CRITERIA.length;
  const total = totalScore(scores);
  // Size comes from the matrix once fully answered; until then keep whatever the
  // project already had (so editing a legacy, unscored project doesn't resize it).
  const size: ProjectSize = allAnswered ? classifyScore(total) : (initialValues?.size || DEFAULT_SIZE);
  const slotsOf = owner.trim() ? capacityOf(owner.trim()) : CAPACITY;

  // Projects grouped by owner for the capacity engine. Seed every team member
  // (even those with nothing on their plate) so the reallocation suggestions can
  // include someone who's currently free, not only owners who already have work.
  const projectsByOwner = useMemo(() => {
    const grouped: Record<string, CapacityItem[]> = {};
    (teamMembers ?? []).forEach(m => { grouped[m.name] ??= []; });
    (projects ?? []).forEach(p => {
      if (isCapacityExempt(p) || isOnHold(p.statusColor)) return;
      (grouped[p.owner] ??= []).push(p);
    });
    return grouped;
  }, [projects, teamMembers]);

  // Capacity verdict for the chosen owner. Null when it fits (or can't be judged).
  // When over capacity it carries who else can take it and when the owner frees up.
  const capacity = useMemo<CapacityVerdict | null>(() => {
    const trimmedOwner = owner.trim();
    if (!projects || !trimmedOwner || !startDate || !endDate) return null;
    if (isCapacityExempt({ title: title.trim(), owner: trimmedOwner })) return null;
    if (isOnHold(statusColor)) return null;
    const candidate: CapacityItem = { id: editingProjectId ?? '__new__', startDate, endDate, size };
    const verdict = evaluateAssignment(
      projectsByOwner, candidate, trimmedOwner, format(new Date(), 'yyyy-MM-dd'), capacityOf, rules.recoveryDays,
    );
    if (verdict.fits) return null;
    // Someone who has left can't take the work on.
    const leavers = new Set((teamMembers ?? []).filter(m => m.left).map(m => m.name));
    return { ...verdict, alternativeOwners: verdict.alternativeOwners.filter(a => !leavers.has(a.owner)) };
  }, [projects, projectsByOwner, teamMembers, owner, title, startDate, endDate, size, statusColor, editingProjectId, capacityOf, rules.recoveryDays]);

  const validateDetails = (): Record<string, string> => {
    const e: Record<string, string> = {};
    if (!title.trim()) e.title = 'Enter a project name';
    if (!hideOwner && !owner.trim()) e.owner = 'Choose who leads it';
    if (!startDate) e.startDate = 'Choose a start date';
    if (!endDate) e.endDate = 'Choose an end date';
    if (startDate && endDate && new Date(endDate) < new Date(startDate)) {
      e.endDate = 'End date must be on or after start date';
    }
    if (cleanLink(areaUrl) === null) e.areaUrl = LINK_ERROR;
    if (cleanLink(requestUrl) === null) e.requestUrl = LINK_ERROR;
    return e;
  };

  const showErrors = (e: Record<string, string>) => {
    setErrors(e);
    const first = Object.keys(FIELD_IDS).find(k => e[k]);
    if (first) formRef.current?.querySelector<HTMLElement>(`#${FIELD_IDS[first]}`)?.focus();
  };

  const setScore = (criterionId: string, score: number) => {
    setScores(prev => ({ ...prev, [criterionId]: score }));
    setHighlightMissing(false);
  };

  const applyPreset = (end: (start: Date) => Date) => {
    const start = startDate || format(new Date(), 'yyyy-MM-dd');
    setStartDate(start);
    setEndDate(format(end(parseISO(start)), 'yyyy-MM-dd'));
    clearError('startDate', 'endDate');
  };

  const checkLink = (key: 'areaUrl' | 'requestUrl', value: string) => {
    if (cleanLink(value) === null) setErrors(p => ({ ...p, [key]: LINK_ERROR }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSaving) return;

    const e = validateDetails();
    if (Object.keys(e).length) { showErrors(e); return; }

    // New projects must be fully scored — the matrix is what sets the size.
    if (!isEditing && !allAnswered) { setErrors({}); setScoringOpen(true); setHighlightMissing(true); return; }

    const scoringToSave: ProjectScoring | undefined = allAnswered
      ? { scores: Object.fromEntries(SCORING_CRITERIA.map(c => [c.id, scores[c.id] as number])), total }
      : initialScoring;

    const typed = withTyped(tagDraft);
    const result = validateForm(projectSchema, {
      title: title.trim(),
      owner: owner.trim(),
      startDate,
      endDate,
      statusColor,
      size,
      scoring: scoringToSave,
      // A tag typed but not yet entered still counts: Save shouldn't drop it.
      tags: typed.tags,
      areaUrl: cleanLink(areaUrl) || undefined,
      requestUrl: cleanLink(requestUrl) || undefined,
    });

    if (!result.success) { showErrors(result.errors); return; }

    // Tags save as one whole list. Leaving the key out when this form didn't
    // change them means a rename can't overwrite a tag a colleague added to the
    // project while the form was open.
    const { tags: finalTags = [], areaUrl: finalArea, requestUrl: finalRequest, ...details } = result.data;
    const openedWith = initialValues?.tags ?? [];
    const tagsEdited =
      finalTags.length !== openedWith.length || finalTags.some((t, i) => t !== openedWith[i]);

    setErrors({});
    setIsSaving(true);
    try {
      await onSubmit({
        ...details,
        ...(tagsEdited && { tags: finalTags }),
        // The old EPR flag already shows here as the EPR tag (utils/projectTags.ts);
        // saving clears it, and the save writes the tags with it (useRoadmap).
        ...(initialValues?.epr === true && { epr: undefined }),
        // Sent only when changed, and as an explicit undefined when cleared:
        // the save is a field-level merge, so an absent key would leave the old
        // value in place.
        ...(typed.programme !== (initialValues?.programme ?? '') && { programme: typed.programme || undefined }),
        ...(finalArea !== initialValues?.areaUrl && { areaUrl: finalArea }),
        ...(finalRequest !== initialValues?.requestUrl && { requestUrl: finalRequest }),
        ...(baselineEndDate !== initialValues?.baselineEndDate && { baselineEndDate }),
        milestones: initialMilestones,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const fieldError = (key: string) =>
    errors[key] ? <span id={`${FIELD_IDS[key]}-error`} className={s.error}>{errors[key]}</span> : null;
  const invalid = (key: string) => ({
    'aria-invalid': !!errors[key],
    'aria-describedby': errors[key] ? `${FIELD_IDS[key]}-error` : undefined,
  });
  const otherErrors = Object.entries(errors).filter(([k, msg]) => msg && !FIELD_IDS[k]).map(([, msg]) => msg);
  const choiceCount = (hideOwner ? 0 : 1) + 1;
  const tagSuggestions = knownTags.filter(t => !tags.includes(t) && !programmeOptions.includes(t));
  const programmeSuggestions = programmeOptions.filter(p => p !== programme);
  const removeIcon = (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );

  const linkField = (key: 'areaUrl' | 'requestUrl', id: string, label: string, value: string, set: (v: string) => void) => {
    const href = errors[key] ? undefined : cleanLink(value) || undefined;
    return (
      <div>
        <Field label={label} htmlFor={id}>
          <input
            id={id}
            type="url"
            value={value}
            onChange={(e) => { set(e.target.value); clearError(key); }}
            onBlur={(e) => checkLink(key, e.target.value)}
            className={`${s.input} ${href ? s.linkInput : ''} ${errors[key] ? s.invalid : ''}`}
            placeholder="Paste a SharePoint link"
            autoComplete="off"
            spellCheck={false}
            {...invalid(key)}
          />
          {href && (
            <a className={s.linkOpen} href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open the ${label.replace('SharePoint ', '')} in a new tab`}>
              Open
            </a>
          )}
        </Field>
        {fieldError(key)}
      </div>
    );
  };

  return (
    <form
      ref={formRef}
      className={`${s.form} ${isSaving ? s.saving : ''}`}
      onSubmit={handleSubmit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.requestSubmit();
      }}
      noValidate
    >
      <div className={s.group}>
        <div>
          <Field label="Project name" htmlFor="pw-title">
            <input
              id="pw-title"
              type="text"
              value={title}
              onChange={(e) => { setTitle(e.target.value); clearError('title'); }}
              className={`${s.input} ${errors.title ? s.invalid : ''}`}
              maxLength={100}
              autoFocus
              {...invalid('title')}
            />
          </Field>
          {fieldError('title')}
        </div>

        <div className={s.choices} style={{ '--cols': Math.max(2, choiceCount) } as CSSProperties}>
          {!hideOwner && (
            <div>
              <Field label="Lead" htmlFor="pw-owner">
                <select
                  id="pw-owner"
                  value={owner}
                  onChange={(e) => { setOwner(e.target.value); clearError('owner'); }}
                  className={`${s.input} ${s.select} ${owner ? '' : s.empty} ${errors.owner ? s.invalid : ''}`}
                  {...invalid('owner')}
                >
                  <option value="" disabled>Choose a person</option>
                  {ownerOptions.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
                <Chevron />
              </Field>
              {fieldError('owner')}
            </div>
          )}
          <Field label="Status" htmlFor="pw-status">
            <span className={s.statusDot} style={{ backgroundColor: statusColor }} />
            <select
              id="pw-status"
              value={statusColor}
              onChange={(e) => setStatusColor(e.target.value)}
              className={`${s.input} ${s.select} ${s.statusSelect}`}
            >
              {ORDERED_STATUSES.map(({ hex, name }) => <option key={hex} value={hex}>{name}</option>)}
            </select>
            <Chevron />
          </Field>
        </div>
      </div>

      <section className={s.section} aria-labelledby="pw-dates-heading">
        <div className={s.headingRow}>
          <h3 id="pw-dates-heading" className={s.heading}>Dates</h3>
          <div className={`${s.chips} ${s.headingAction}`}>
            {DURATION_PRESETS.map(preset => (
              <button key={preset.label} type="button" className={s.chip} onClick={() => applyPreset(preset.end)}>
                {preset.label}
              </button>
            ))}
          </div>
        </div>
        <div
          id="pw-dates"
          tabIndex={-1}
          aria-invalid={!!(errors.startDate || errors.endDate)}
          aria-describedby={errors.startDate || errors.endDate ? 'pw-dates-error' : undefined}
        >
          <DateRangeRail
            startDate={startDate}
            endDate={endDate}
            onChange={(sNew, eNew) => {
              setStartDate(sNew);
              setEndDate(eNew);
              clearError('startDate', 'endDate');
            }}
          />
        </div>
        {(errors.startDate || errors.endDate) && (
          <span id="pw-dates-error" className={s.error}>{errors.startDate || errors.endDate}</span>
        )}
        {isEditing && endDate && (
          <p className={s.note}>
            {baselineEndDate
              ? `First planned to end ${format(parseISO(baselineEndDate), 'd MMM yyyy')}${slip ? `, now ${describeSlip(slip)}` : ''}.`
              : 'First planned end not recorded.'}
            {baselineEndDate !== endDate && (
              <button type="button" className={s.textBtn} onClick={() => setBaselineEndDate(endDate)}>
                {baselineEndDate ? 'Re-plan from this end date' : 'Record this end date'}
              </button>
            )}
          </p>
        )}
      </section>

      <section className={s.section} aria-labelledby="pw-size-heading">
        <div className={s.headingRow}>
          <h3 id="pw-size-heading" className={s.heading}>Size</h3>
          {allAnswered || !scoringOpen ? (
            <span key={`${size}-${allAnswered}`} className={s.result}>
              <strong>{SIZE_LABELS[size]}</strong>
              <span className={s.muted}>
                {SIZE_SLOTS[size]} of {slotsOf} slots{allAnswered ? '' : ', not scored yet'}
              </span>
            </span>
          ) : (
            <>
            <span
              className={s.track}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={SCORING_CRITERIA.length}
              aria-valuenow={answeredCount}
              aria-label="Questions answered"
            >
              <span className={s.trackFill} style={{ transform: `scaleX(${answeredCount / SCORING_CRITERIA.length})` }} />
            </span>
            <span className={highlightMissing ? s.missing : s.muted} aria-live="polite">
              {highlightMissing
                ? `Answer the last ${SCORING_CRITERIA.length - answeredCount} to set the size`
                : `${answeredCount} of ${SCORING_CRITERIA.length} answered`}
            </span>
            </>
          )}
          {!scoringOpen && (
            <button type="button" className={`${s.textBtn} ${s.headingAction}`} onClick={() => setScoringOpen(true)}>
              {allAnswered ? 'Change answers' : 'Answer questions'}
            </button>
          )}
        </div>
        {scoringOpen && (
          <div className={s.questions}>
            {SCORING_CRITERIA.map(c => {
              const picked = scores[c.id];
              const id = `pw-score-${c.id}`;
              return (
                <Field key={c.id} label={c.area} htmlFor={id}>
                  <select
                    id={id}
                    value={picked ?? ''}
                    onChange={(e) => setScore(c.id, Number(e.target.value))}
                    className={`${s.input} ${s.select} ${picked == null ? s.empty : ''} ${highlightMissing && picked == null ? s.invalid : ''}`}
                    title={picked != null ? c.options[picked].detail : c.question}
                    aria-invalid={highlightMissing && picked == null}
                  >
                    <option value="" disabled>{c.question}</option>
                    {c.options.map(o => <option key={o.score} value={o.score}>{o.label}</option>)}
                  </select>
                  <Chevron />
                </Field>
              );
            })}
          </div>
        )}
        {capacity && (
          <div className={s.capacity}>
            <span className={s.capacityMsg}>
              <strong>{owner.trim()}</strong> is over capacity ({capacity.peakLoad} of {capacityOf(owner.trim())} slots). You can still save.
            </span>
            {capacity.alternativeOwners.length > 0 ? (
              <div className={s.chips}>
                <span className={s.muted}>Give it to</span>
                {capacity.alternativeOwners.slice(0, 4).map(a => (
                  <button key={a.owner} type="button" className={s.chip} onClick={() => setOwner(a.owner)}>
                    {a.owner} <span className={s.muted}>{a.freeSlots} free</span>
                  </button>
                ))}
              </div>
            ) : capacity.availableFrom ? (
              <span className={s.muted}>Free from {format(parseISO(capacity.availableFrom), 'd MMM yyyy')}.</span>
            ) : null}
          </div>
        )}
      </section>

      <div className={s.group}>
        <div className={s.pair}>
          {linkField('areaUrl', 'pw-area', 'SharePoint project area', areaUrl, setAreaUrl)}
          {linkField('requestUrl', 'pw-request', 'SharePoint request log entry', requestUrl, setRequestUrl)}
        </div>
        <div>
          <Field label={programmeOptions.length > 0 ? 'Programme and tags' : 'Tags'} htmlFor="pw-tag">
            <div className={s.tagBox}>
              {programme && (
                <span className={`${s.tag} ${s.programmeTag}`} title="Programme">
                  {programme}
                  <button
                    type="button"
                    className={s.tagRemove}
                    onClick={() => setProgramme('')}
                    aria-label={`Remove programme ${programme}`}
                  >
                    {removeIcon}
                  </button>
                </span>
              )}
              {tags.map(tag => (
                <span key={tag} className={s.tag}>
                  {tag}
                  <button
                    type="button"
                    className={s.tagRemove}
                    onClick={() => setTags(prev => prev.filter(t => t !== tag))}
                    aria-label={`Remove tag ${tag}`}
                  >
                    {removeIcon}
                  </button>
                </span>
              ))}
              <input
                id="pw-tag"
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  // Enter on an empty box falls through and saves the form.
                  if (e.key === ',' || (e.key === 'Enter' && tagDraft.trim())) {
                    e.preventDefault();
                    commitTagDraft();
                  } else if (e.key === 'Backspace' && !tagDraft) {
                    if (tags.length > 0) setTags(prev => prev.slice(0, -1));
                    else if (programme) setProgramme('');
                  }
                }}
                className={s.tagInput}
                placeholder={
                  tags.length || programme ? ''
                    : programmeOptions.length > 0 ? 'Choose a programme below, or type a tag'
                      : 'Add a tag, then press Enter'
                }
                autoComplete="off"
                maxLength={50}
              />
            </div>
          </Field>
          {fieldError('tags')}
        </div>
        {(programmeSuggestions.length > 0 || tagSuggestions.length > 0) && (
          <div className={s.chips}>
            {programmeSuggestions.length > 0 && <span className={s.chipsLabel}>Programme</span>}
            {programmeSuggestions.map(p => (
              <button
                key={p}
                type="button"
                className={`${s.chip} ${s.programmeChip}`}
                onClick={() => setProgramme(p)}
                aria-label={programme ? `Change programme to ${p}` : `Set programme to ${p}`}
              >
                {p}
              </button>
            ))}
            {tagSuggestions.length > 0 && <span className={s.chipsLabel}>Tags</span>}
            {tagSuggestions.map(t => (
              <button
                key={t}
                type="button"
                className={s.chip}
                onClick={() => setTags(prev => addTag(prev, t, knownTags))}
                aria-label={`Add tag ${t}`}
              >
                + {t}
              </button>
            ))}
          </div>
        )}
      </div>

      {otherErrors.length > 0 && (
        <div className={form.error} role="alert">{otherErrors.join('. ')}</div>
      )}

      <div className={s.footer}>
        {isEditing && onDelete ? (
          showDeleteConfirm ? (
            <div className={s.deleteConfirm}>
              <span>Delete this project?</span>
              <button type="button" onClick={() => setShowDeleteConfirm(false)} className={s.textBtn}>Cancel</button>
              <button type="button" onClick={onDelete} className={s.dangerBtn}>Delete</button>
            </div>
          ) : (
            <button type="button" className={s.deleteBtn} onClick={() => setShowDeleteConfirm(true)}>Delete project</button>
          )
        ) : <span />}
        <div className={s.footerRight}>
          <button type="button" className={s.cancelBtn} onClick={onCancel}>Cancel</button>
          <button type="submit" className={s.primaryBtn} disabled={isSaving}>
            {isSaving ? (<><span className={form.spinner} />Saving…</>) : isEditing ? 'Save' : 'Create project'}
          </button>
        </div>
      </div>
    </form>
  );
}
