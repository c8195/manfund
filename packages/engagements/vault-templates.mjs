/**
 * Project-type workflow templates with flowchart-style checklists & loop-back edges.
 * Templates: FEATURE_FILM | SHORT_FILM | MUSIC_SCORE | REELS
 * Clean-room design informed by R35 (cgwire/kitsu, AGPL-3.0, study only — zero code copied).
 */

export const WORKFLOW_TEMPLATES = Object.freeze({
  FEATURE_FILM: {
    templateType: 'FEATURE_FILM',
    label: 'Feature Film',
    description: 'Full multi-phase feature pipeline from locked script through theatrical/festival delivery.',
    steps: [
      {
        stepOrder: 1, stepKey: 'SCRIPT_LOCK', title: 'Script & Rights Lock', phaseGroup: 'Development',
        checklistItems: ['Final draft locked', 'Chain-of-title docs archived', 'Sensitive scenes flagged for Vault lockdown'],
        loopTargetStepKey: null,
      },
      {
        stepOrder: 2, stepKey: 'PRE_PROD', title: 'Pre-Production & Crew', phaseGroup: 'Pre-Production',
        checklistItems: ['Department heads onboarded (8 steps)', 'Call sheets & safety plan approved', 'Budget plan locked'],
        loopTargetStepKey: 'SCRIPT_LOCK',
      },
      {
        stepOrder: 3, stepKey: 'PRINCIPAL_SHOOT', title: 'Principal Photography', phaseGroup: 'Production',
        checklistItems: ['Daily opt-in attendance logged', 'Dailies checksum verified', 'Expense receipts uploaded'],
        loopTargetStepKey: 'PRE_PROD',
      },
      {
        stepOrder: 4, stepKey: 'POST_EDIT', title: 'Offline Edit & VFX', phaseGroup: 'Post-Production',
        checklistItems: ['Assembly & director cut watermarked', 'VFX shot list cleared', 'Music temp cues documented'],
        loopTargetStepKey: 'PRINCIPAL_SHOOT',
      },
      {
        stepOrder: 5, stepKey: 'FINAL_REVIEW', title: 'Sound, Grade & QC Review', phaseGroup: 'Review',
        checklistItems: ['Sound mix approved', 'DI color grade locked', 'Legal/EPK evidence pack exported'],
        loopTargetStepKey: 'POST_EDIT',
      },
      {
        stepOrder: 6, stepKey: 'DELIVERY', title: 'Master Delivery & Wrap', phaseGroup: 'Delivery',
        checklistItems: ['Master SHA-256 archived', 'Temporary Vault grants revoked', 'Wrap summary digest sent'],
        loopTargetStepKey: 'FINAL_REVIEW',
      },
    ],
  },
  SHORT_FILM: {
    templateType: 'SHORT_FILM',
    label: 'Short Film',
    description: 'Compact festival-ready workflow with fast loop-back review gates.',
    steps: [
      {
        stepOrder: 1, stepKey: 'TREATMENT', title: 'Treatment & Script', phaseGroup: 'Development',
        checklistItems: ['Short script finalized', 'Location list cleared'],
        loopTargetStepKey: null,
      },
      {
        stepOrder: 2, stepKey: 'PREP_CAST', title: 'Casting & Shoot Prep', phaseGroup: 'Pre-Production',
        checklistItems: ['Cast/crew agreements signed', 'Call sheet published'],
        loopTargetStepKey: 'TREATMENT',
      },
      {
        stepOrder: 3, stepKey: 'SHOOT', title: 'Shoot Days', phaseGroup: 'Production',
        checklistItems: ['Attendance & safety logged', 'Footage SHA-256 backed up'],
        loopTargetStepKey: 'PREP_CAST',
      },
      {
        stepOrder: 4, stepKey: 'EDIT_REVIEW', title: 'Edit & Feedback Loop', phaseGroup: 'Post-Production',
        checklistItems: ['Picture lock reviewed', 'Audio mix & subtitles checked'],
        loopTargetStepKey: 'SHOOT',
      },
      {
        stepOrder: 5, stepKey: 'FESTIVAL_MASTER', title: 'Festival Master Ready', phaseGroup: 'Delivery',
        checklistItems: ['EPK evidence exported', 'Crew access reviewed'],
        loopTargetStepKey: 'EDIT_REVIEW',
      },
    ],
  },
  MUSIC_SCORE: {
    templateType: 'MUSIC_SCORE',
    label: 'Music / Score',
    description: 'Spotting session through stem masters with composer/director revision loops.',
    steps: [
      {
        stepOrder: 1, stepKey: 'SPOTTING', title: 'Spotting Session', phaseGroup: 'Development',
        checklistItems: ['Cue sheet timestamps agreed', 'Temp reference embeds added'],
        loopTargetStepKey: null,
      },
      {
        stepOrder: 2, stepKey: 'COMPOSITION', title: 'Demos & Themes', phaseGroup: 'Composition',
        checklistItems: ['Main theme mockups uploaded', 'Watermark trace active on previews'],
        loopTargetStepKey: 'SPOTTING',
      },
      {
        stepOrder: 3, stepKey: 'RECORDING', title: 'Live Tracking / Stems', phaseGroup: 'Production',
        checklistItems: ['Session musician consents signed', 'Expense receipts attached'],
        loopTargetStepKey: 'COMPOSITION',
      },
      {
        stepOrder: 4, stepKey: 'MIX_MASTER', title: 'Mix & Mastering Review', phaseGroup: 'Post-Production',
        checklistItems: ['Loudness & sync checked', 'Director revision sign-off'],
        loopTargetStepKey: 'RECORDING',
      },
      {
        stepOrder: 5, stepKey: 'CUE_DELIVERY', title: 'Cue Delivery & Split Sheet', phaseGroup: 'Delivery',
        checklistItems: ['Final stems SHA-256 logged', 'Rights/credits evidence archived'],
        loopTargetStepKey: 'MIX_MASTER',
      },
    ],
  },
  REELS: {
    templateType: 'REELS',
    label: 'Reels / Vertical Series',
    description: 'Rapid vertical production loop for multi-reel campaigns and promos.',
    steps: [
      {
        stepOrder: 1, stepKey: 'HOOK_SCRIPT', title: 'Concept & Hook Script', phaseGroup: 'Concept',
        checklistItems: ['Beat sheet approved', 'Aspect ratio & caption plan set'],
        loopTargetStepKey: null,
      },
      {
        stepOrder: 2, stepKey: 'CAPTURE', title: 'Capture & Audio', phaseGroup: 'Production',
        checklistItems: ['Vertical plates captured', 'Clean dialogue/VO recorded'],
        loopTargetStepKey: 'HOOK_SCRIPT',
      },
      {
        stepOrder: 3, stepKey: 'CUT_QA', title: 'Cut, Captions & QA', phaseGroup: 'Post-Production',
        checklistItems: ['Captions WCAG verified', 'NSFW/brand safety checked'],
        loopTargetStepKey: 'CAPTURE',
      },
      {
        stepOrder: 4, stepKey: 'PUBLISH_PACK', title: 'Export & Approval', phaseGroup: 'Delivery',
        checklistItems: ['Watermarked preview approved', 'Final export archived'],
        loopTargetStepKey: 'CUT_QA',
      },
    ],
  },
});

export function getWorkflowTemplate(templateType) {
  const key = String(templateType || '').trim().toUpperCase();
  return WORKFLOW_TEMPLATES[key] ?? null;
}

export function listWorkflowTemplates() {
  return Object.values(WORKFLOW_TEMPLATES);
}
