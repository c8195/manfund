'use client';

import { ArrowRightLeft, Eye, FileText, FolderPlus, GitBranch, History, KeyRound, Lock, ShieldAlert, ShieldCheck, Trash2, Users } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { TextDiffViewer } from './text-diff-viewer';
import { VaultAssetUploader } from './studio-vault/vault-asset-uploader';
import { VaultNodeBoard } from './studio-vault/vault-node-board';
import { VaultPolicyGate } from './studio-vault/vault-policy-gate';
import { VaultWorkflowAndOps } from './studio-vault/vault-workflow-and-ops';
import { Alert, Badge, Disclosure, EmptyState, Field } from './ui';
import { UnsavedChangesBanner } from './unsaved-changes-banner';
import { apiGet, apiPost, formatApiError } from '../lib/api';
import { useI18n, type Locale } from '../lib/i18n';
import { useUnsavedChangesGuard } from '../lib/use-unsaved-changes';

interface FolderRow {
  id: string;
  vault_id: string;
  name: string;
  visibility: string;
  department: string | null;
  requires_lockdown: boolean;
}

interface DocRow {
  id: string;
  folder_id: string;
  title: string;
  doc_kind: string;
  current_version_id: string;
  revision_label: string;
  version_number: number;
  page_count: number;
}

interface DocVersionRow {
  id: string;
  versionNumber: number;
  revisionLabel: string;
  sha256Digest: string;
  pageCount: number;
  createdAt: string;
}

interface TaskRow {
  id: string;
  title: string;
  department: string;
  status: string;
  assignee_member_id?: string | null;
  due_date?: string | null;
  dueDate?: string | null;
  is_first_responsibility?: boolean;
  isFirstResponsibility?: boolean;
}

interface DepRow {
  taskId: string;
  dependsOnTaskId: string;
}

interface RosterRow {
  memberId: string;
  displayName: string;
  roleTitle: string;
  department: string;
  status: string;
  contactPreference: string;
}

interface MemberRow {
  roleId: string;
  memberId: string;
  displayName: string;
  department: string;
  roleTitle: string;
  status: string;
  accessTier: string;
}

interface AuditRow {
  seq: number;
  id: string;
  actorId: string;
  action: string;
  result: string;
  reason: string;
  createdAt: string;
  entryHash: string;
}

interface SebHandoffResponse {
  handoffId: string;
  projectId: string;
  purpose: string;
  expiresAt: string;
  handoffToken?: string;
  nonce?: string;
  configKey?: string;
  configDownloadPath?: string;
  launchUri?: string | null;
  device?: {
    platform?: string;
    isMobile?: boolean;
    sebSupported?: boolean;
    alternative?: string | null;
  };
}

interface WatermarkTraceMatch {
  traceAlias: string;
  viewerId: string;
  documentVersionId: string;
  derivativeFormat: string;
  derivativeSha256: string;
  originalSha256?: string | null;
  pageNumber: number;
  lockdownVerified: boolean;
  createdAt: string;
}

interface RevealTraceResponse {
  projectId: string;
  traceAlias: string;
  matches: WatermarkTraceMatch[];
}

function formatVersionSnapshot(v: DocVersionRow): string {
  return [
    `Version: v${v.versionNumber}`,
    `Label: ${v.revisionLabel}`,
    `Pages: ${v.pageCount}`,
    `SHA-256: ${v.sha256Digest}`,
    `Created: ${v.createdAt}`,
  ].join('\n');
}

const VAULT_COPY: Record<Locale, {
  tabDashboard: string;
  tabDocs: string;
  tabRoster: string;
  tabAudit: string;
  ownerWorkspace: string;
  crewDashboard: string;
  leadLabel: string;
  projectLeadFallback: string;
  activeCrewSuffix: string;
  newTaskLabel: string;
  newTaskPlaceholder: string;
  deptLabel: string;
  assignMemberLabel: string;
  unassignedOpt: string;
  dueDateLabel: string;
  addTaskBtn: string;
  noTasksBody: string;
  duePrefix: string;
  dependsOnPrefix: string;
  dependsOnSuffix: string;
  firstResponsibility: string;
  statusForPrefix: string;
  addDepSummary: string;
  taskSelectLabel: string;
  selectTaskOpt: string;
  dependsOnWord: string;
  prereqSelectLabel: string;
  selectPrereqOpt: string;
  linkBtn: string;
  pageWord: string;
  tracePrefix: string;
  prevBtn: string;
  nextBtn: string;
  closeBtn: string;
  createDisclosureSummary: string;
  createFolderHeading: string;
  folderNameLabel: string;
  folderNamePlaceholder: string;
  folderVisLabel: string;
  visAllMembers: string;
  visDeptOnly: string;
  visOwnerOnly: string;
  folderDeptLabel: string;
  folderDeptPlaceholder: string;
  requireLockdown: string;
  createFolderBtn: string;
  addDocHeading: string;
  docFolderLabel: string;
  docKindLabel: string;
  kindScript: string;
  kindCallSheet: string;
  kindSchedule: string;
  kindBrief: string;
  docTitleLabel: string;
  docTitlePlaceholder: string;
  docBodyLabel: string;
  docBodyPlaceholder: string;
  saveDocBtn: string;
  noDocsBody: string;
  moveFolderPrefix: string;
  revisionsBtn: string;
  previewBtn: string;
  revLabelInput: string;
  revLabelPlaceholder: string;
  revBodyInput: string;
  revBodyPlaceholder: string;
  addRevisionBtn: string;
  noGrantsBody: string;
  revokeBtn: string;
  noRosterBody: string;
  noAuditBody: string;
  msgFolderCreated: string;
  msgDocSaved: string;
  msgRevRequired: string;
  msgRevAdded: string;
  msgDocMoved: string;
  msgTaskAdded: string;
  msgDepAdded: string;
  msgMemberRevoked: string;
  snapshotCompareTitle: string;
  baseVersionLabel: string;
  targetVersionLabel: string;
  sebHandoffHeading: string;
  sebHandoffHint: string;
  sebPurposeLabel: string;
  sebPurposePreview: string;
  sebPurposeAssessment: string;
  sebPurposeAdmin: string;
  sebTtlLabel: string;
  sebIssueBtn: string;
  sebDownloadConfigBtn: string;
  sebLaunchLinkLabel: string;
  sebIssuedStatus: string;
  sebFallbackHeading: string;
  traceHeading: string;
  traceHint: string;
  traceAliasLabel: string;
  traceAliasPlaceholder: string;
  traceSubmitBtn: string;
  traceMfaPrompt: string;
  traceMfaLink: string;
  traceEmptyMatches: string;
  traceViewerPrefix: string;
  traceLockdownVerified: string;
  traceLockdownUnverified: string;
}> = {
  en: {
    tabDashboard: 'Dashboard & Tasks',
    tabDocs: 'Folders & Previews',
    tabRoster: 'Roster',
    tabAudit: 'Audit Log',
    ownerWorkspace: 'Owner workspace',
    crewDashboard: 'Crew dashboard',
    leadLabel: 'Lead:',
    projectLeadFallback: 'Project lead',
    activeCrewSuffix: 'active crew',
    newTaskLabel: 'New task',
    newTaskPlaceholder: 'e.g. Lock camera test schedule',
    deptLabel: 'Department',
    assignMemberLabel: 'Assign member',
    unassignedOpt: 'Unassigned / owner',
    dueDateLabel: 'Due date',
    addTaskBtn: 'Add task',
    noTasksBody: 'No tasks assigned yet.',
    duePrefix: 'Due',
    dependsOnPrefix: 'Depends on',
    dependsOnSuffix: 'task(s)',
    firstResponsibility: 'First responsibility',
    statusForPrefix: 'Status for',
    addDepSummary: 'Add task dependency (DAG cycle-checked)',
    taskSelectLabel: 'Task',
    selectTaskOpt: 'Select task…',
    dependsOnWord: 'depends on',
    prereqSelectLabel: 'Depends on task',
    selectPrereqOpt: 'Select prerequisite…',
    linkBtn: 'Link',
    pageWord: 'Page',
    tracePrefix: 'Trace',
    prevBtn: 'Prev',
    nextBtn: 'Next',
    closeBtn: 'Close',
    createDisclosureSummary: 'Create folder or add new document',
    createFolderHeading: 'Create folder',
    folderNameLabel: 'Folder name',
    folderNamePlaceholder: 'Folder name (e.g. Production Scripts)',
    folderVisLabel: 'Folder visibility',
    visAllMembers: 'All active members',
    visDeptOnly: 'Department only',
    visOwnerOnly: 'Owner only',
    folderDeptLabel: 'Department scope',
    folderDeptPlaceholder: 'Department (e.g. Camera)',
    requireLockdown: 'Require lockdown browser proof',
    createFolderBtn: 'Create folder',
    addDocHeading: 'Add document (immutable Rev 1)',
    docFolderLabel: 'Destination folder',
    docKindLabel: 'Document kind',
    kindScript: 'Script',
    kindCallSheet: 'Call sheet',
    kindSchedule: 'Schedule',
    kindBrief: 'Brief',
    docTitleLabel: 'Document title',
    docTitlePlaceholder: 'Document title',
    docBodyLabel: 'Synthetic preview text',
    docBodyPlaceholder: 'Synthetic preview text (separate pages with --- on its own line)',
    saveDocBtn: 'Save document',
    noDocsBody: 'No accessible documents in this Vault yet.',
    moveFolderPrefix: 'Move',
    revisionsBtn: 'Revisions',
    previewBtn: 'Preview',
    revLabelInput: 'Revision label',
    revLabelPlaceholder: 'Rev 2 label',
    revBodyInput: 'Updated page text',
    revBodyPlaceholder: 'Updated page text (separate with ---)',
    addRevisionBtn: 'Add revision',
    noGrantsBody: 'No crew role grants issued yet.',
    revokeBtn: 'Revoke',
    noRosterBody: 'No active crew members in your visible department scope yet.',
    noAuditBody: 'No audit events recorded for this project yet.',
    msgFolderCreated: 'Vault folder created.',
    msgDocSaved: 'Document saved with immutable revision 1.',
    msgRevRequired: 'Enter a revision label (e.g. Rev 2).',
    msgRevAdded: 'Immutable revision added and set as current.',
    msgDocMoved: 'Document moved. Target folder policy applies immediately to all previews.',
    msgTaskAdded: 'Task added to project board.',
    msgDepAdded: 'Task dependency added (DAG cycle check passed).',
    msgMemberRevoked: 'Member role and all active preview tokens revoked immediately.',
    snapshotCompareTitle: 'Metadata snapshot diff:',
    baseVersionLabel: 'Base version',
    targetVersionLabel: 'Target version',
    sebHandoffHeading: 'Safe Exam Browser (.seb) Handoff Launch',
    sebHandoffHint: 'Issue a single-use lockdown launch token and download the project .seb configuration (Windows/macOS/iOS).',
    sebPurposeLabel: 'Launch purpose',
    sebPurposePreview: 'Vault Preview',
    sebPurposeAssessment: 'Assessment Room',
    sebPurposeAdmin: 'Vault Admin',
    sebTtlLabel: 'Token TTL (seconds)',
    sebIssueBtn: 'Issue .seb Handoff',
    sebDownloadConfigBtn: 'Download .seb Config',
    sebLaunchLinkLabel: 'Launch in Safe Exam Browser',
    sebIssuedStatus: 'Handoff issued',
    sebFallbackHeading: 'Unsupported SEB Device Alternative',
    traceHeading: 'Watermark Trace Attribution',
    traceHint: 'Look up an opaque watermark trace alias (e.g. MF-A1B2C3D4-E5F6A7) with fresh MFA to attribute leaked derivatives.',
    traceAliasLabel: 'Opaque watermark trace alias',
    traceAliasPlaceholder: 'e.g. MF-A1B2C3D4-E5F6A7',
    traceSubmitBtn: 'Reveal Trace Attribution',
    traceMfaPrompt: 'Fresh MFA step-up verification is required before revealing watermark trace attribution.',
    traceMfaLink: 'Complete MFA Step-Up in Security Settings',
    traceEmptyMatches: 'No watermark trace records matched that alias.',
    traceViewerPrefix: 'Viewer account:',
    traceLockdownVerified: 'Lockdown verified',
    traceLockdownUnverified: 'Standard preview',
  },
  hi: {
    tabDashboard: 'डैशबोर्ड और कार्य',
    tabDocs: 'फ़ोल्डर और पूर्वावलोकन',
    tabRoster: 'रोस्टर',
    tabAudit: 'ऑडिट लॉग',
    ownerWorkspace: 'स्वामी कार्यक्षेत्र',
    crewDashboard: 'क्रू डैशबोर्ड',
    leadLabel: 'प्रमुख:',
    projectLeadFallback: 'प्रोजेक्ट प्रमुख',
    activeCrewSuffix: 'सक्रिय क्रू',
    newTaskLabel: 'नया कार्य',
    newTaskPlaceholder: 'जैसे कैमरा टेस्ट शेड्यूल लॉक करें',
    deptLabel: 'विभाग',
    assignMemberLabel: 'सदस्य असाइन करें',
    unassignedOpt: 'अनिर्दिष्ट / स्वामी',
    dueDateLabel: 'नियत तिथि',
    addTaskBtn: 'कार्य जोड़ें',
    noTasksBody: 'अभी तक कोई कार्य नहीं सौंपा गया।',
    duePrefix: 'नियत',
    dependsOnPrefix: 'निर्भर:',
    dependsOnSuffix: 'कार्य',
    firstResponsibility: 'पहली जिम्मेदारी',
    statusForPrefix: 'स्थिति:',
    addDepSummary: 'कार्य निर्भरता जोड़ें (DAG चक्र जांच)',
    taskSelectLabel: 'कार्य',
    selectTaskOpt: 'कार्य चुनें…',
    dependsOnWord: 'निर्भर करता है',
    prereqSelectLabel: 'पूर्वापेक्षा कार्य',
    selectPrereqOpt: 'पूर्वापेक्षा चुनें…',
    linkBtn: 'लिंक करें',
    pageWord: 'पृष्ठ',
    tracePrefix: 'ट्रेस',
    prevBtn: 'पिछला',
    nextBtn: 'अगला',
    closeBtn: 'बंद करें',
    createDisclosureSummary: 'फ़ोल्डर बनाएं या नया दस्तावेज़ जोड़ें',
    createFolderHeading: 'फ़ोल्डर बनाएं',
    folderNameLabel: 'फ़ोल्डर नाम',
    folderNamePlaceholder: 'फ़ोल्डर नाम (जैसे प्रोडक्शन स्क्रिप्ट्स)',
    folderVisLabel: 'फ़ोल्डर दृश्यता',
    visAllMembers: 'सभी सक्रिय सदस्य',
    visDeptOnly: 'केवल विभाग',
    visOwnerOnly: 'केवल स्वामी',
    folderDeptLabel: 'विभाग दायरा',
    folderDeptPlaceholder: 'विभाग (जैसे कैमरा)',
    requireLockdown: 'लॉकडाउन ब्राउज़र प्रमाण आवश्यक',
    createFolderBtn: 'फ़ोल्डर बनाएं',
    addDocHeading: 'दस्तावेज़ जोड़ें (अपरिवर्तनीय Rev 1)',
    docFolderLabel: 'गंतव्य फ़ोल्डर',
    docKindLabel: 'दस्तावेज़ प्रकार',
    kindScript: 'स्क्रिप्ट',
    kindCallSheet: 'कॉल शीट',
    kindSchedule: 'शेड्यूल',
    kindBrief: 'ब्रीफ',
    docTitleLabel: 'दस्तावेज़ शीर्षक',
    docTitlePlaceholder: 'दस्तावेज़ शीर्षक',
    docBodyLabel: 'सिंथेटिक पूर्वावलोकन पाठ',
    docBodyPlaceholder: 'सिंथेटिक पूर्वावलोकन पाठ (पृष्ठों को --- से अलग करें)',
    saveDocBtn: 'दस्तावेज़ सहेजें',
    noDocsBody: 'इस वॉल्ट में अभी तक कोई सुलभ दस्तावेज़ नहीं है।',
    moveFolderPrefix: 'स्थानांतरित करें:',
    revisionsBtn: 'संशोधन',
    previewBtn: 'पूर्वावलोकन',
    revLabelInput: 'संशोधन लेबल',
    revLabelPlaceholder: 'Rev 2 लेबल',
    revBodyInput: 'अद्यतन पृष्ठ पाठ',
    revBodyPlaceholder: 'अद्यतन पाठ (--- से अलग करें)',
    addRevisionBtn: 'संशोधन जोड़ें',
    noGrantsBody: 'अभी तक कोई क्रू भूमिका अनुदान जारी नहीं किया गया।',
    revokeBtn: 'निरस्त करें',
    noRosterBody: 'आपके दृश्य विभाग में अभी कोई सक्रिय सदस्य नहीं है।',
    noAuditBody: 'इस प्रोजेक्ट के लिए अभी कोई ऑडिट ईवेंट दर्ज नहीं है।',
    msgFolderCreated: 'वॉल्ट फ़ोल्डर बनाया गया।',
    msgDocSaved: 'अपरिवर्तनीय संशोधन 1 के साथ दस्तावेज़ सहेजा गया।',
    msgRevRequired: 'संशोधन लेबल दर्ज करें (जैसे Rev 2)।',
    msgRevAdded: 'अपरिवर्तनीय संशोधन जोड़ा गया और वर्तमान के रूप में सेट किया गया।',
    msgDocMoved: 'दस्तावेज़ स्थानांतरित। लक्ष्य फ़ोल्डर नीति तुरंत लागू होती है।',
    msgTaskAdded: 'प्रोजेक्ट बोर्ड में कार्य जोड़ा गया।',
    msgDepAdded: 'कार्य निर्भरता जोड़ी गई (DAG जांच सफल)।',
    msgMemberRevoked: 'सदस्य भूमिका और सभी सक्रिय पूर्वावलोकन टोकन तुरंत निरस्त।',
    snapshotCompareTitle: 'मेटाडेटा स्नैपशॉट अंतर:',
    baseVersionLabel: 'आधार संस्करण',
    targetVersionLabel: 'लक्ष्य संस्करण',
    sebHandoffHeading: 'सेफ एग्जाम ब्राउज़र (.seb) हैंडऑफ़ लॉन्च',
    sebHandoffHint: 'एकल-उपयोग लॉकडाउन लॉन्च टोकन जारी करें और प्रोजेक्ट .seb कॉन्फ़िगरेशन डाउनलोड करें (Windows/macOS/iOS)।',
    sebPurposeLabel: 'लॉन्च उद्देश्य',
    sebPurposePreview: 'वॉल्ट पूर्वावलोकन',
    sebPurposeAssessment: 'मूल्यांकन कक्ष',
    sebPurposeAdmin: 'वॉल्ट व्यवस्थापक',
    sebTtlLabel: 'टोकन अवधि (सेकंड)',
    sebIssueBtn: '.seb हैंडऑफ़ जारी करें',
    sebDownloadConfigBtn: '.seb कॉन्फ़िग डाउनलोड करें',
    sebLaunchLinkLabel: 'सेफ एग्जाम ब्राउज़र में खोलें',
    sebIssuedStatus: 'हैंडऑफ़ जारी किया गया',
    sebFallbackHeading: 'असमर्थित SEB डिवाइस विकल्प',
    traceHeading: 'वॉटरमार्क ट्रेस एट्रिब्यूशन',
    traceHint: 'लीक हुए डेरिवेटिव की पहचान के लिए ताज़ा MFA के साथ अपारदर्शी वॉटरमार्क ट्रेस उपनाम खोजें।',
    traceAliasLabel: 'वॉटरमार्क ट्रेस उपनाम',
    traceAliasPlaceholder: 'जैसे MF-A1B2C3D4-E5F6A7',
    traceSubmitBtn: 'ट्रेस एट्रिब्यूशन दिखाएं',
    traceMfaPrompt: 'वॉटरमार्क ट्रेस एट्रिब्यूशन देखने के लिए ताज़ा MFA सत्यापन आवश्यक है।',
    traceMfaLink: 'सुरक्षा सेटिंग्स में MFA पूरा करें',
    traceEmptyMatches: 'इस उपनाम के लिए कोई वॉटरमार्क ट्रेस नहीं मिला।',
    traceViewerPrefix: 'दर्शक खाता:',
    traceLockdownVerified: 'लॉकडाउन सत्यापित',
    traceLockdownUnverified: 'मानक पूर्वावलोकन',
  },
  te: {
    tabDashboard: 'డ్యాష్‌బోర్డ్ & పనులు',
    tabDocs: 'ఫోల్డర్లు & ప్రివ్యూలు',
    tabRoster: 'రోస్టర్',
    tabAudit: 'ఆడిట్ లాగ్',
    ownerWorkspace: 'యజమాని కార్యస్థలం',
    crewDashboard: 'క్రూ డ్యాష్‌బోర్డ్',
    leadLabel: 'లీడ్:',
    projectLeadFallback: 'ప్రాజెక్ట్ లీడ్',
    activeCrewSuffix: 'చురుకైన క్రూ',
    newTaskLabel: 'కొత్త పని',
    newTaskPlaceholder: 'ఉదా. కెమెరా టెస్ట్ షెడ్యూల్ లాక్ చేయండి',
    deptLabel: 'విభాగం',
    assignMemberLabel: 'సభ్యుడిని కేటాయించండి',
    unassignedOpt: 'కేటాయించనిది / యజమాని',
    dueDateLabel: 'గడువు తేదీ',
    addTaskBtn: 'పని జోడించండి',
    noTasksBody: 'ఇంకా పనులు కేటాయించబడలేదు.',
    duePrefix: 'గడువు',
    dependsOnPrefix: 'ఆధారపడుతుంది:',
    dependsOnSuffix: 'పని(లు)',
    firstResponsibility: 'మొదటి బాధ్యత',
    statusForPrefix: 'స్థితి:',
    addDepSummary: 'పని డిపెండెన్సీ జోడించండి (DAG తనిఖీ)',
    taskSelectLabel: 'పని',
    selectTaskOpt: 'పనిని ఎంచుకోండి…',
    dependsOnWord: 'ఆధారపడుతుంది',
    prereqSelectLabel: 'ముందస్తు పని',
    selectPrereqOpt: 'ముందస్తు పనిని ఎంచుకోండి…',
    linkBtn: 'లింక్ చేయండి',
    pageWord: 'పేజీ',
    tracePrefix: 'ట్రేస్',
    prevBtn: 'మునుపటి',
    nextBtn: 'తదుపరి',
    closeBtn: 'మూసివేయండి',
    createDisclosureSummary: 'ఫోల్డర్ సృష్టించండి లేదా కొత్త పత్రం జోడించండి',
    createFolderHeading: 'ఫోల్డర్ సృష్టించండి',
    folderNameLabel: 'ఫోల్డర్ పేరు',
    folderNamePlaceholder: 'ఫోల్డర్ పేరు (ఉదా. ప్రొడక్షన్ స్క్రిప్ట్స్)',
    folderVisLabel: 'ఫోల్డర్ దృశ్యమానత',
    visAllMembers: 'చురుకైన సభ్యులందరూ',
    visDeptOnly: 'విభాగం మాత్రమే',
    visOwnerOnly: 'యజమాని మాత్రమే',
    folderDeptLabel: 'విభాగ పరిధి',
    folderDeptPlaceholder: 'విభాగం (ఉదా. కెమెరా)',
    requireLockdown: 'లాక్‌డౌన్ బ్రౌజర్ రుజువు అవసరం',
    createFolderBtn: 'ఫోల్డర్ సృష్టించండి',
    addDocHeading: 'పత్రం జోడించండి (మార్పులేని Rev 1)',
    docFolderLabel: 'గమ్య ఫోల్డర్',
    docKindLabel: 'పత్రం రకం',
    kindScript: 'స్క్రిప్ట్',
    kindCallSheet: 'కాల్ షీట్',
    kindSchedule: 'షెడ్యూల్',
    kindBrief: 'బ్రీఫ్',
    docTitleLabel: 'పత్రం శీర్షిక',
    docTitlePlaceholder: 'పత్రం శీర్షిక',
    docBodyLabel: 'సింథటిక్ ప్రివ్యూ టెక్స్ట్',
    docBodyPlaceholder: 'సింథటిక్ ప్రివ్యూ టెక్స్ట్ (పేజీలను --- తో వేరు చేయండి)',
    saveDocBtn: 'పత్రం సేవ్ చేయండి',
    noDocsBody: 'ఈ వాల్ట్‌లో ఇంకా అందుబాటులో ఉన్న పత్రాలు లేవు.',
    moveFolderPrefix: 'తరలించు',
    revisionsBtn: 'సవరణలు',
    previewBtn: 'ప్రివ్యూ',
    revLabelInput: 'సవరణ లేబుల్',
    revLabelPlaceholder: 'Rev 2 లేబుల్',
    revBodyInput: 'నవీకరించిన పేజీ టెక్స్ట్',
    revBodyPlaceholder: 'నవీకరించిన టెక్స్ట్ (--- తో వేరు చేయండి)',
    addRevisionBtn: 'సవరణ జోడించండి',
    noGrantsBody: 'ఇంకా క్రూ రోల్ అనుమతులు జారీ కాలేదు.',
    revokeBtn: 'రద్దు చేయండి',
    noRosterBody: 'మీ విభాగ పరిధిలో చురుకైన సభ్యులు ఇంకా లేరు.',
    noAuditBody: 'ఈ ప్రాజెక్ట్ కోసం ఇంకా ఆడిట్ ఈవెంట్లు నమోదు కాలేదు.',
    msgFolderCreated: 'వాల్ట్ ఫోల్డర్ సృష్టించబడింది.',
    msgDocSaved: 'మార్పులేని సవరణ 1తో పత్రం సేవ్ అయింది.',
    msgRevRequired: 'సవరణ లేబుల్ నమోదు చేయండి (ఉదా. Rev 2).',
    msgRevAdded: 'మార్పులేని సవరణ జోడించబడింది.',
    msgDocMoved: 'పత్రం తరలించబడింది. లక్ష్య ఫోల్డర్ విధానం వెంటనే వర్తిస్తుంది.',
    msgTaskAdded: 'ప్రాజెక్ట్ బోర్డుకు పని జోడించబడింది.',
    msgDepAdded: 'పని డిపెండెన్సీ జోడించబడింది.',
    msgMemberRevoked: 'సభ్యుని పాత్ర మరియు ప్రివ్యూ టోకెన్‌లు వెంటనే రద్దు చేయబడ్డాయి.',
    snapshotCompareTitle: 'మెటాడేటా స్నాప్‌షాట్ తేడా:',
    baseVersionLabel: 'బేస్ వెర్షన్',
    targetVersionLabel: 'లక్ష్య వెర్షన్',
    sebHandoffHeading: 'సేఫ్ ఎగ్జామ్ బ్రౌజర్ (.seb) హ్యాండ్ఆఫ్ లాంచ్',
    sebHandoffHint: 'సింగిల్-యూజ్ లాక్‌డౌన్ లాంచ్ టోకెన్‌ను జారీ చేసి ప్రాజెక్ట్ .seb కాన్ఫిగ్‌ను డౌన్‌లోడ్ చేయండి (Windows/macOS/iOS).',
    sebPurposeLabel: 'లాంచ్ ఉద్దేశ్యం',
    sebPurposePreview: 'వాల్ట్ ప్రివ్యూ',
    sebPurposeAssessment: 'అసెస్‌మెంట్ రూమ్',
    sebPurposeAdmin: 'వాల్ట్ అడ్మిన్',
    sebTtlLabel: 'టోకెన్ వ్యవధి (సెకన్లు)',
    sebIssueBtn: '.seb హ్యాండ్ఆఫ్ జారీ చేయండి',
    sebDownloadConfigBtn: '.seb కాన్ఫిగ్ డౌన్‌లోడ్',
    sebLaunchLinkLabel: 'సేఫ్ ఎగ్జామ్ బ్రౌజర్‌లో ప్రారంభించండి',
    sebIssuedStatus: 'హ్యాండ్ఆఫ్ జారీ చేయబడింది',
    sebFallbackHeading: 'మద్దతు లేని SEB పరికర ప్రత్యామ్నాయం',
    traceHeading: 'వాటర్‌మార్క్ ట్రేస్ అట్రిబ్యూషన్',
    traceHint: 'లీక్ అయిన ఫైళ్ల నిర్ధారణ కోసం తాజా MFAతో వాటర్‌మార్క్ ట్రేస్ అలియాస్‌ను శోధించండి.',
    traceAliasLabel: 'వాటర్‌మార్క్ ట్రేస్ అలియాస్',
    traceAliasPlaceholder: 'ఉదా. MF-A1B2C3D4-E5F6A7',
    traceSubmitBtn: 'ట్రేస్ అట్రిబ్యూషన్ చూపించు',
    traceMfaPrompt: 'వాటర్‌మార్క్ ట్రేస్ అట్రిబ్యూషన్ చూడటానికి తాజా MFA ధృవీకరణ అవసరం.',
    traceMfaLink: 'భద్రతా సెట్టింగ్‌లలో MFA పూర్తి చేయండి',
    traceEmptyMatches: 'ఆ అలియాస్‌కు వాటర్‌మార్క్ ట్రేస్ రికార్డులు ఏవీ లేవు.',
    traceViewerPrefix: 'వీక్షకుల ఖాతా:',
    traceLockdownVerified: 'లాక్‌డౌన్ ధృవీకరించబడింది',
    traceLockdownUnverified: 'ప్రామాణిక ప్రివ్యూ',
  },
  ta: {
    tabDashboard: 'டாஷ்போர்டு & பணிகள்',
    tabDocs: 'கோப்புறைகள் & முன்னோட்டம்',
    tabRoster: 'பட்டியல்',
    tabAudit: 'தணிக்கை பதிவு',
    ownerWorkspace: 'உரிமையாளர் பணியிடம்',
    crewDashboard: 'குழு டாஷ்போர்டு',
    leadLabel: 'தலைவர்:',
    projectLeadFallback: 'திட்டத் தலைவர்',
    activeCrewSuffix: 'செயலில் உள்ள குழு',
    newTaskLabel: 'புதிய பணி',
    newTaskPlaceholder: 'எ.கா. கேமரா சோதனை அட்டவணையைப் பூட்டு',
    deptLabel: 'துறை',
    assignMemberLabel: 'உறுப்பினரை ஒதுக்கு',
    unassignedOpt: 'ஒதுக்கப்படாதது / உரிமையாளர்',
    dueDateLabel: 'கடைசி தேதி',
    addTaskBtn: 'பணியைச் சேர்',
    noTasksBody: 'இன்னும் பணிகள் எதுவும் ஒதுக்கப்படவில்லை.',
    duePrefix: 'கடைசி நாள்',
    dependsOnPrefix: 'சார்ந்துள்ளது:',
    dependsOnSuffix: 'பணி(கள்)',
    firstResponsibility: 'முதல் பொறுப்பு',
    statusForPrefix: 'நிலை:',
    addDepSummary: 'பணி சார்பு சேர் (DAG சுழற்சி சோதனை)',
    taskSelectLabel: 'பணி',
    selectTaskOpt: 'பணியைத் தேர்ந்தெடுக்கவும்…',
    dependsOnWord: 'சார்ந்துள்ளது',
    prereqSelectLabel: 'முன்தேவை பணி',
    selectPrereqOpt: 'முன்தேவையைத் தேர்ந்தெடுக்கவும்…',
    linkBtn: 'இணை',
    pageWord: 'பக்கம்',
    tracePrefix: 'தடம்',
    prevBtn: 'முந்தைய',
    nextBtn: 'அடுத்த',
    closeBtn: 'மூடு',
    createDisclosureSummary: 'கோப்புறை உருவாக்கு அல்லது புதிய ஆவணம் சேர்',
    createFolderHeading: 'கோப்புறை உருவாக்கு',
    folderNameLabel: 'கோப்புறை பெயர்',
    folderNamePlaceholder: 'கோப்புறை பெயர் (எ.கா. தயாரிப்பு ஸ்கிரிப்டுகள்)',
    folderVisLabel: 'கோப்புறை பார்வை',
    visAllMembers: 'செயலில் உள்ள அனைவரும்',
    visDeptOnly: 'துறை மட்டும்',
    visOwnerOnly: 'உரிமையாளர் மட்டும்',
    folderDeptLabel: 'துறை வரம்பு',
    folderDeptPlaceholder: 'துறை (எ.கா. கேமரா)',
    requireLockdown: 'லாக்டவுன் உலாவி சான்று தேவை',
    createFolderBtn: 'கோப்புறை உருவாக்கு',
    addDocHeading: 'ஆவணம் சேர் (மாற்ற முடியாத Rev 1)',
    docFolderLabel: 'இலக்கு கோப்புறை',
    docKindLabel: 'ஆவண வகை',
    kindScript: 'ஸ்கிரிப்ட்',
    kindCallSheet: 'கால் ஷீட்',
    kindSchedule: 'அட்டவணை',
    kindBrief: 'சுருக்கம்',
    docTitleLabel: 'ஆவணத் தலைப்பு',
    docTitlePlaceholder: 'ஆவணத் தலைப்பு',
    docBodyLabel: 'செயற்கை முன்னோட்ட உரை',
    docBodyPlaceholder: 'செயற்கை முன்னோட்ட உரை (பக்கங்களை --- மூலம் பிரிக்கவும்)',
    saveDocBtn: 'ஆவணத்தை சேமி',
    noDocsBody: 'இந்த வால்ட்டில் அணுகக்கூடிய ஆவணங்கள் இன்னும் இல்லை.',
    moveFolderPrefix: 'நகர்த்து',
    revisionsBtn: 'திருத்தங்கள்',
    previewBtn: 'முன்னோட்டம்',
    revLabelInput: 'திருத்தப் பெயர்',
    revLabelPlaceholder: 'Rev 2 பெயர்',
    revBodyInput: 'புதுப்பிக்கப்பட்ட பக்க உரை',
    revBodyPlaceholder: 'புதுப்பிக்கப்பட்ட உரை (--- மூலம் பிரிக்கவும்)',
    addRevisionBtn: 'திருத்தம் சேர்',
    noGrantsBody: 'இன்னும் குழு பங்கு அனுமதிகள் வழங்கப்படவில்லை.',
    revokeBtn: 'ரத்து செய்',
    noRosterBody: 'உங்கள் துறை வரம்பில் செயலில் உள்ள உறுப்பினர்கள் இன்னும் இல்லை.',
    noAuditBody: 'இந்தத் திட்டத்திற்கான தணிக்கை நிகழ்வுகள் இன்னும் பதிவு செய்யப்படவில்லை.',
    msgFolderCreated: 'வால்ட் கோப்புறை உருவாக்கப்பட்டது.',
    msgDocSaved: 'மாற்ற முடியாத திருத்தம் 1 உடன் ஆவணம் சேமிக்கப்பட்டது.',
    msgRevRequired: 'திருத்தப் பெயரை உள்ளிடவும் (எ.கா. Rev 2).',
    msgRevAdded: 'மாற்ற முடியாத திருத்தம் சேர்க்கப்பட்டது.',
    msgDocMoved: 'ஆவணம் நகர்த்தப்பட்டது. இலக்கு கோப்புறை கொள்கை உடனடியாக பொருந்தும்.',
    msgTaskAdded: 'திட்டப் பலகையில் பணி சேர்க்கப்பட்டது.',
    msgDepAdded: 'பணி சார்பு சேர்க்கப்பட்டது.',
    msgMemberRevoked: 'உறுப்பினர் பங்கு மற்றும் முன்னோட்ட டோக்கன்கள் உடனடியாக ரத்து செய்யப்பட்டன.',
    snapshotCompareTitle: 'மெட்டாடேட்டா ஸ்னாப்ஷாட் வேறுபாடு:',
    baseVersionLabel: 'அடிப்படை பதிப்பு',
    targetVersionLabel: 'இலக்கு பதிப்பு',
    sebHandoffHeading: 'பாதுகாப்பான தேர்வு உலாவி (.seb) ஹேண்ட்ஆஃப் துவக்கம்',
    sebHandoffHint: 'ஒருமுறைப் பயன்படுத்தும் லாக்டவுன் டோக்கனை வழங்கி .seb கட்டமைப்பைப் பதிவிறக்கவும் (Windows/macOS/iOS).',
    sebPurposeLabel: 'துவக்க நோக்கம்',
    sebPurposePreview: 'வால்ட் முன்னோட்டம்',
    sebPurposeAssessment: 'மதிப்பீட்டு அறை',
    sebPurposeAdmin: 'வால்ட் நிர்வாகி',
    sebTtlLabel: 'டோக்கன் கால அளவு (வினாடிகள்)',
    sebIssueBtn: '.seb ஹேண்ட்ஆஃப் வழங்கு',
    sebDownloadConfigBtn: '.seb கட்டமைப்பைப் பதிவிறக்கு',
    sebLaunchLinkLabel: 'பாதுகாப்பான தேர்வு உலாவியில் திற',
    sebIssuedStatus: 'ஹேண்ட்ஆஃப் வழங்கப்பட்டது',
    sebFallbackHeading: 'ஆதரிக்கப்படாத SEB சாதன மாற்று',
    traceHeading: 'வாட்டர்மார்க் தடயப் பண்புக்கூறு',
    traceHint: 'கசிந்த கோப்புகளைக் கண்டறிய புதிய MFA உடன் வாட்டர்மார்க் தடய மாற்றுப்பெயரைத் தேடுங்கள்.',
    traceAliasLabel: 'வாட்டர்மார்க் தடய மாற்றுப்பெயர்',
    traceAliasPlaceholder: 'எ.கா. MF-A1B2C3D4-E5F6A7',
    traceSubmitBtn: 'தடயப் பண்புக்கூறைக் காட்டு',
    traceMfaPrompt: 'வாட்டர்மார்க் தடயப் பண்புக்கூறைக் காண புதிய MFA சரிபார்ப்பு தேவை.',
    traceMfaLink: 'பாதுகாப்பு அமைப்புகளில் MFA-ஐ முடிக்கவும்',
    traceEmptyMatches: 'அந்த மாற்றுப்பெயருக்கு வாட்டர்மார்க் தடயப் பதிவுகள் எதுவும் இல்லை.',
    traceViewerPrefix: 'பார்வையாளர் கணக்கு:',
    traceLockdownVerified: 'லாக்டவுன் சரிபார்க்கப்பட்டது',
    traceLockdownUnverified: 'நிலையான முன்னோட்டம்',
  },
};

export function VaultB07Workspace({ vaultId, projectId, isOwner }: { vaultId: string; projectId: string; isOwner: boolean }) {
  const { locale, t } = useI18n();
  const c = VAULT_COPY[locale] ?? VAULT_COPY.en;

  const [tab, setTab] = useState<'dashboard' | 'docs' | 'roster' | 'audit' | 'policy' | 'assets' | 'board' | 'workflow'>('dashboard');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [dashboard, setDashboard] = useState<{ view?: string; leadName?: string; department?: string; roleTitle?: string; memberCount?: number; onboardingState?: string } | null>(null);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [deps, setDeps] = useState<DepRow[]>([]);
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [versionsByDoc, setVersionsByDoc] = useState<Record<string, DocVersionRow[]>>({});
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);

  const [folderName, setFolderName] = useState('');
  const [folderVis, setFolderVis] = useState('ALL_ACTIVE_MEMBERS');
  const [folderDept, setFolderDept] = useState('');
  const [folderLockdown, setFolderLockdown] = useState(false);

  const [docFolderId, setDocFolderId] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [docKind, setDocKind] = useState('SCRIPT');
  const [docBody, setDocBody] = useState('');
  const [revLabelByDoc, setRevLabelByDoc] = useState<Record<string, string>>({});
  const [revBodyByDoc, setRevBodyByDoc] = useState<Record<string, string>>({});
  const [diffPairByDoc, setDiffPairByDoc] = useState<Record<string, { beforeId: string; afterId: string }>>({});

  const [previewState, setPreviewState] = useState<{ token: string; page: number; pageCount: number; imageDataUrl?: string; viewerAlias?: string; title?: string; revisionLabel?: string } | null>(null);

  const [taskTitle, setTaskTitle] = useState('');
  const [taskDept, setTaskDept] = useState('Camera');
  const [taskDue, setTaskDue] = useState('');
  const [taskAssignee, setTaskAssignee] = useState('');
  const [depTask, setDepTask] = useState('');
  const [depOn, setDepOn] = useState('');

  const [sebPurpose, setSebPurpose] = useState<'VAULT_PREVIEW' | 'ASSESSMENT_ROOM' | 'VAULT_ADMIN'>('VAULT_PREVIEW');
  const [sebTtlSeconds, setSebTtlSeconds] = useState(180);
  const [sebHandoff, setSebHandoff] = useState<SebHandoffResponse | null>(null);

  const [traceAlias, setTraceAlias] = useState('');
  const [traceResult, setTraceResult] = useState<RevealTraceResponse | null>(null);
  const [traceMfaRequired, setTraceMfaRequired] = useState(false);

  const isDirty =
    folderName.trim().length > 0 ||
    docTitle.trim().length > 0 ||
    docBody.trim().length > 0 ||
    taskTitle.trim().length > 0 ||
    Object.values(revLabelByDoc).some((v) => v.trim().length > 0) ||
    Object.values(revBodyByDoc).some((v) => v.trim().length > 0);

  useUnsavedChangesGuard(isDirty);

  const loadAll = useCallback(async () => {
    const [dRes, tRes, docRes, rRes] = await Promise.all([
      apiGet<'engagements/dashboard', typeof dashboard>('engagements/dashboard', { projectId }),
      apiGet<'engagements/tasks/list', { tasks: TaskRow[]; dependencies: DepRow[] }>('engagements/tasks/list', { projectId }),
      apiGet<'engagements/docs', { folders: FolderRow[]; documents: DocRow[] }>('engagements/docs', { projectId }),
      apiGet<'engagements/roster', { roster: RosterRow[] }>('engagements/roster', { projectId }),
    ]);
    if (dRes.ok) setDashboard(dRes.data);
    if (tRes.ok) {
      setTasks(tRes.data.tasks ?? []);
      setDeps(tRes.data.dependencies ?? []);
    }
    if (docRes.ok) {
      setFolders(docRes.data.folders ?? []);
      setDocs(docRes.data.documents ?? []);
      setDocFolderId((prev) => prev || docRes.data.folders?.[0]?.id || '');
    }
    if (rRes.ok) setRoster(rRes.data.roster ?? []);
    if (isOwner) {
      const [mRes, aRes] = await Promise.all([
        apiGet<'engagements/members', { members: MemberRow[] }>('engagements/members', { projectId }),
        apiGet<'engagements/audit', { events: AuditRow[] }>('engagements/audit', { projectId }),
      ]);
      if (mRes.ok) setMembers(mRes.data.members ?? []);
      if (aRes.ok) setAudit(aRes.data.events ?? []);
    }
  }, [projectId, isOwner]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreateFolder(e: FormEvent) {
    e.preventDefault();
    if (!folderName.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/docs/folder', {
      vaultId, name: folderName.trim(), visibility: folderVis, department: folderVis === 'DEPARTMENT_ONLY' ? folderDept.trim() : null, requiresLockdown: folderLockdown,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setFolderName('');
    setNotice({ tone: 'success', text: c.msgFolderCreated });
    await loadAll();
  }

  async function handleCreateDoc(e: FormEvent) {
    e.preventDefault();
    if (!docFolderId || !docTitle.trim()) return;
    setBusy(true);
    setNotice(null);
    const pages = docBody.trim() ? docBody.split('\n---\n').map((s) => s.trim()).filter(Boolean) : [`${docTitle.trim()} — ${c.pageWord} 1`];
    const res = await apiPost('engagements/docs/create', {
      folderId: docFolderId, title: docTitle.trim(), docKind, revisionLabel: 'Rev 1', pages,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setDocTitle('');
    setDocBody('');
    setNotice({ tone: 'success', text: c.msgDocSaved });
    await loadAll();
  }

  async function handleAddRevision(docId: string) {
    const revLabel = (revLabelByDoc[docId] ?? '').trim();
    const revBody = (revBodyByDoc[docId] ?? '').trim();
    if (!revLabel) return setNotice({ tone: 'warning', text: c.msgRevRequired });
    setBusy(true);
    setNotice(null);
    const pages = revBody ? revBody.split('\n---\n').map((s) => s.trim()).filter(Boolean) : [`${revLabel} — ${c.pageWord} 1`];
    const res = await apiPost('engagements/docs/version', {
      documentId: docId, revisionLabel: revLabel, pages,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setRevLabelByDoc((prev) => ({ ...prev, [docId]: '' }));
    setRevBodyByDoc((prev) => ({ ...prev, [docId]: '' }));
    setNotice({ tone: 'success', text: c.msgRevAdded });
    await loadAll();
    await loadVersions(docId);
  }

  async function loadVersions(docId: string) {
    const res = await apiGet<'engagements/docs/versions', { versions: DocVersionRow[] }>('engagements/docs/versions', { documentId: docId });
    if (res.ok) {
      const list = res.data.versions ?? [];
      setVersionsByDoc((prev) => ({ ...prev, [docId]: list }));
      if (list.length >= 2) {
        const sorted = [...list].sort((a, b) => a.versionNumber - b.versionNumber);
        setDiffPairByDoc((prev) => ({
          ...prev,
          [docId]: {
            beforeId: sorted[sorted.length - 2].id,
            afterId: sorted[sorted.length - 1].id,
          },
        }));
      }
    }
  }

  async function handleMoveDoc(docId: string, targetFolderId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/docs/move', { documentId: docId, targetFolderId });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: c.msgDocMoved });
    await loadAll();
  }

  async function handleOpenPreview(versionId: string) {
    setBusy(true);
    setNotice(null);
    const tokRes = await apiPost<'engagements/docs/preview-token', { previewToken: string; pageCount: number; title: string; revisionLabel: string }>('engagements/docs/preview-token', {
      documentVersionId: versionId, ttlSeconds: 120,
    });
    if (!tokRes.ok) {
      setBusy(false);
      return setNotice({ tone: 'warning', text: formatApiError(tokRes.error, tokRes.status) });
    }
    const pageRes = await apiPost<'engagements/docs/preview-page', { imageDataUrl: string; viewerAlias: string; page: number; pageCount: number; title: string; revisionLabel: string }>('engagements/docs/preview-page', {
      previewToken: tokRes.data.previewToken, page: 1,
    });
    setBusy(false);
    if (!pageRes.ok) return setNotice({ tone: 'warning', text: formatApiError(pageRes.error, pageRes.status) });
    setPreviewState({
      token: tokRes.data.previewToken,
      page: pageRes.data.page,
      pageCount: pageRes.data.pageCount,
      imageDataUrl: pageRes.data.imageDataUrl,
      viewerAlias: pageRes.data.viewerAlias,
      title: pageRes.data.title,
      revisionLabel: pageRes.data.revisionLabel,
    });
  }

  async function handleChangePage(nextPage: number) {
    if (!previewState) return;
    setBusy(true);
    setNotice(null);
    const pageRes = await apiPost<'engagements/docs/preview-page', { imageDataUrl: string; viewerAlias: string; page: number; pageCount: number }>('engagements/docs/preview-page', {
      previewToken: previewState.token, page: nextPage,
    });
    setBusy(false);
    if (!pageRes.ok) {
      setPreviewState(null);
      return setNotice({ tone: 'danger', text: formatApiError(pageRes.error, pageRes.status) });
    }
    setPreviewState((prev) => prev ? { ...prev, page: pageRes.data.page, imageDataUrl: pageRes.data.imageDataUrl, viewerAlias: pageRes.data.viewerAlias } : null);
  }

  async function handleCreateTask(e: FormEvent) {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/tasks', {
      projectId,
      department: taskDept.trim() || 'Camera',
      title: taskTitle.trim(),
      assigneeMemberId: taskAssignee || null,
      dueDate: taskDue || null,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setTaskTitle('');
    setNotice({ tone: 'success', text: c.msgTaskAdded });
    await loadAll();
  }

  async function handleTaskStatus(taskId: string, status: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/tasks/status', { taskId, status });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    await loadAll();
  }

  async function handleAddDep(e: FormEvent) {
    e.preventDefault();
    if (!depTask || !depOn) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/tasks/dependency', { taskId: depTask, dependsOnTaskId: depOn });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: c.msgDepAdded });
    await loadAll();
  }

  async function handleRevokeMember(roleId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/members/revoke', { roleId, reason: 'Revoked by project owner in Vault' });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: c.msgMemberRevoked });
    await loadAll();
  }

  async function handleIssueSebHandoff(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const boundedTtl = Math.min(600, Math.max(30, Math.floor(Number(sebTtlSeconds) || 180)));
    const res = await apiPost<'engagements/seb/handoff', SebHandoffResponse>('engagements/seb/handoff', {
      projectId,
      purpose: sebPurpose,
      ttlSeconds: boundedTtl,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setSebHandoff(res.data);
    setNotice({ tone: 'success', text: `${c.sebIssuedStatus} (${res.data.purpose}).` });
  }

  async function handleRevealTrace(e: FormEvent) {
    e.preventDefault();
    const cleanedAlias = traceAlias.trim();
    if (!cleanedAlias) return;
    setBusy(true);
    setNotice(null);
    setTraceMfaRequired(false);
    const res = await apiPost<'engagements/docs/reveal-trace', RevealTraceResponse>('engagements/docs/reveal-trace', {
      projectId,
      traceAlias: cleanedAlias,
    });
    setBusy(false);
    if (!res.ok) {
      if (res.status === 403 && res.error === 'MFA_STEP_UP_REQUIRED') {
        setTraceMfaRequired(true);
        return;
      }
      return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    }
    setTraceResult(res.data);
  }

  return (
    <div className="mf-atelier-card mf-stack" style={{ marginTop: '0.5rem', minWidth: 0, padding: '1.25rem' }}>
      <div className="mf-atelier-tab-bar" role="group" aria-label="Vault workspace views">
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'dashboard' ? 'mf-btn-primary' : 'mf-btn-ghost'}`} onClick={() => setTab('dashboard')}>
          <ShieldCheck size={14} /> {c.tabDashboard} ({tasks.length})
        </button>
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'docs' ? 'mf-btn-primary' : 'mf-btn-ghost'}`} onClick={() => setTab('docs')}>
          <FileText size={14} /> {c.tabDocs} ({docs.length})
        </button>
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'roster' ? 'mf-btn-primary' : 'mf-btn-ghost'}`} onClick={() => setTab('roster')}>
          <Users size={14} /> {c.tabRoster} ({isOwner ? members.length : roster.length})
        </button>
        {isOwner && (
          <button type="button" className={`mf-btn mf-btn-sm ${tab === 'audit' ? 'mf-btn-primary' : 'mf-btn-ghost'}`} onClick={() => setTab('audit')}>
            <Eye size={14} /> {c.tabAudit} ({audit.length})
          </button>
        )}
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'policy' ? 'mf-btn-primary' : 'mf-btn-ghost'}`} onClick={() => setTab('policy')}>
          <Lock size={14} /> Policy &amp; Sessions
        </button>
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'assets' ? 'mf-btn-primary' : 'mf-btn-ghost'}`} onClick={() => setTab('assets')}>
          <ShieldAlert size={14} /> Assets &amp; NSFW
        </button>
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'board' ? 'mf-btn-primary' : 'mf-btn-ghost'}`} onClick={() => setTab('board')}>
          <GitBranch size={14} /> Node Board
        </button>
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'workflow' ? 'mf-btn-primary' : 'mf-btn-ghost'}`} onClick={() => setTab('workflow')}>
          <FileText size={14} /> Workflow &amp; Ops
        </button>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <UnsavedChangesBanner isDirty={isDirty} />

      {tab === 'dashboard' && (
        <div className="mf-stack">
          <div className="mf-row-between mf-wrap">
            <div>
              <strong>{dashboard?.view === 'OWNER' ? c.ownerWorkspace : `${c.crewDashboard} · ${dashboard?.department ?? ''}`}</strong>
              <div className="mf-hint">
                {c.leadLabel} {dashboard?.leadName ?? c.projectLeadFallback}
                {dashboard?.memberCount != null ? ` · ${dashboard.memberCount} ${c.activeCrewSuffix}` : ''}
              </div>
            </div>
            {dashboard?.onboardingState && <Badge tone="info">{dashboard.onboardingState.replaceAll('_', ' ')}</Badge>}
          </div>

          {isOwner && (
            <form onSubmit={handleCreateTask} className="mf-card-subtle mf-stack-sm">
              <div className="mf-grid-2">
                <Field htmlFor={`task-title-${projectId}`} label={c.newTaskLabel}>
                  <input id={`task-title-${projectId}`} className="mf-input" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder={c.newTaskPlaceholder} />
                </Field>
                <Field htmlFor={`task-dept-${projectId}`} label={c.deptLabel}>
                  <input id={`task-dept-${projectId}`} className="mf-input" value={taskDept} onChange={(e) => setTaskDept(e.target.value)} />
                </Field>
              </div>
              <div className="mf-row mf-wrap">
                <select aria-label={c.assignMemberLabel} className="mf-select" style={{ maxWidth: 220 }} value={taskAssignee} onChange={(e) => setTaskAssignee(e.target.value)}>
                  <option value="">{c.unassignedOpt}</option>
                  {members.filter((m) => m.status === 'ACTIVE').map((m) => <option key={m.memberId} value={m.memberId}>{m.displayName} ({m.department})</option>)}
                </select>
                <input type="date" aria-label={c.dueDateLabel} className="mf-input" style={{ maxWidth: 180 }} value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
                <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>{c.addTaskBtn}</button>
              </div>
            </form>
          )}

          <div className="mf-stack-sm">
            {tasks.length === 0 ? (
              <EmptyState title={t('emptyTitle')} body={c.noTasksBody} />
            ) : (
              tasks.map((task) => {
                const taskDeps = deps.filter((d) => d.taskId === task.id);
                return (
                  <div key={task.id} className="mf-card-subtle mf-row-between mf-wrap" style={{ gap: '0.5rem' }}>
                    <div>
                      <strong>{task.title}</strong>
                      <div className="mf-hint">
                        {task.department}{(task.due_date || task.dueDate) ? ` · ${c.duePrefix} ${task.due_date ?? task.dueDate}` : ''}
                        {taskDeps.length > 0 && ` · ${c.dependsOnPrefix} ${taskDeps.length} ${c.dependsOnSuffix}`}
                      </div>
                    </div>
                    <div className="mf-row">
                      {(task.is_first_responsibility || task.isFirstResponsibility) && <Badge tone="info">{c.firstResponsibility}</Badge>}
                      <select aria-label={`${c.statusForPrefix} ${task.title}`} className="mf-select" style={{ width: 'auto' }} value={task.status} disabled={busy} onChange={(e) => void handleTaskStatus(task.id, e.target.value)}>
                        <option value="TODO">TODO</option>
                        <option value="IN_PROGRESS">IN_PROGRESS</option>
                        <option value="DONE">DONE</option>
                        <option value="BLOCKED">BLOCKED</option>
                      </select>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {isOwner && tasks.length >= 2 && (
            <Disclosure summary={c.addDepSummary}>
              <form onSubmit={handleAddDep} className="mf-row mf-wrap">
                <select aria-label={c.taskSelectLabel} className="mf-select" value={depTask} onChange={(e) => setDepTask(e.target.value)}>
                  <option value="">{c.selectTaskOpt}</option>
                  {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
                </select>
                <span className="mf-hint"><GitBranch size={13} /> {c.dependsOnWord}</span>
                <select aria-label={c.prereqSelectLabel} className="mf-select" value={depOn} onChange={(e) => setDepOn(e.target.value)}>
                  <option value="">{c.selectPrereqOpt}</option>
                  {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
                </select>
                <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{c.linkBtn}</button>
              </form>
            </Disclosure>
          )}
        </div>
      )}

      {tab === 'docs' && (
        <div className="mf-stack">
          {previewState && (
            <div className="mf-card-subtle mf-stack-sm">
              <div className="mf-row-between mf-wrap">
                <strong>{previewState.title} ({previewState.revisionLabel}) — {c.pageWord} {previewState.page} / {previewState.pageCount}</strong>
                <div className="mf-row">
                  <Badge tone="info">{c.tracePrefix} {previewState.viewerAlias}</Badge>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || previewState.page <= 1} onClick={() => void handleChangePage(previewState.page - 1)}>{c.prevBtn}</button>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || previewState.page >= previewState.pageCount} onClick={() => void handleChangePage(previewState.page + 1)}>{c.nextBtn}</button>
                  <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setPreviewState(null)}>{c.closeBtn}</button>
                </div>
              </div>
              {previewState.imageDataUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewState.imageDataUrl}
                  alt={`Watermarked preview page ${previewState.page}`}
                  loading="lazy"
                  decoding="async"
                  width={820}
                  height={440}
                  style={{ width: '100%', height: 'auto', aspectRatio: '820 / 440', borderRadius: 12, border: '1px solid var(--mf-border)' }}
                />
              )}
            </div>
          )}

          {isOwner && (
            <Disclosure summary={c.createDisclosureSummary}>
              <div className="mf-stack">
                <form onSubmit={handleCreateFolder} className="mf-card-subtle mf-stack-sm">
                  <strong><FolderPlus size={14} style={{ verticalAlign: '-2px' }} /> {c.createFolderHeading}</strong>
                  <div className="mf-grid-2">
                    <Field htmlFor={`folder-name-${projectId}`} label={c.folderNameLabel}>
                      <input id={`folder-name-${projectId}`} className="mf-input" placeholder={c.folderNamePlaceholder} value={folderName} onChange={(e) => setFolderName(e.target.value)} />
                    </Field>
                    <Field htmlFor={`folder-vis-${projectId}`} label={c.folderVisLabel}>
                      <select id={`folder-vis-${projectId}`} className="mf-select" value={folderVis} onChange={(e) => setFolderVis(e.target.value)}>
                        <option value="ALL_ACTIVE_MEMBERS">{c.visAllMembers}</option>
                        <option value="DEPARTMENT_ONLY">{c.visDeptOnly}</option>
                        <option value="OWNER_ONLY">{c.visOwnerOnly}</option>
                      </select>
                    </Field>
                  </div>
                  <div className="mf-row mf-wrap">
                    {folderVis === 'DEPARTMENT_ONLY' && (
                      <Field htmlFor={`folder-dept-${projectId}`} label={c.folderDeptLabel}>
                        <input id={`folder-dept-${projectId}`} className="mf-input" style={{ maxWidth: 220 }} placeholder={c.folderDeptPlaceholder} value={folderDept} onChange={(e) => setFolderDept(e.target.value)} />
                      </Field>
                    )}
                    <label className="mf-row" style={{ gap: '0.4rem', fontSize: '0.85rem' }}>
                      <input type="checkbox" checked={folderLockdown} onChange={(e) => setFolderLockdown(e.target.checked)} />
                      {c.requireLockdown}
                    </label>
                    <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>{c.createFolderBtn}</button>
                  </div>
                </form>

                {folders.length > 0 && (
                  <form onSubmit={handleCreateDoc} className="mf-card-subtle mf-stack-sm">
                    <strong>{c.addDocHeading}</strong>
                    <div className="mf-grid-2">
                      <Field htmlFor={`doc-folder-${projectId}`} label={c.docFolderLabel}>
                        <select id={`doc-folder-${projectId}`} className="mf-select" value={docFolderId} onChange={(e) => setDocFolderId(e.target.value)}>
                          {folders.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.visibility})</option>)}
                        </select>
                      </Field>
                      <Field htmlFor={`doc-kind-${projectId}`} label={c.docKindLabel}>
                        <select id={`doc-kind-${projectId}`} className="mf-select" value={docKind} onChange={(e) => setDocKind(e.target.value)}>
                          <option value="SCRIPT">{c.kindScript}</option>
                          <option value="CALL_SHEET">{c.kindCallSheet}</option>
                          <option value="SCHEDULE">{c.kindSchedule}</option>
                          <option value="BRIEF">{c.kindBrief}</option>
                        </select>
                      </Field>
                    </div>
                    <Field htmlFor={`doc-title-${projectId}`} label={c.docTitleLabel}>
                      <input id={`doc-title-${projectId}`} className="mf-input" placeholder={c.docTitlePlaceholder} value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
                    </Field>
                    <Field htmlFor={`doc-body-${projectId}`} label={c.docBodyLabel}>
                      <textarea id={`doc-body-${projectId}`} className="mf-input" rows={2} placeholder={c.docBodyPlaceholder} value={docBody} onChange={(e) => setDocBody(e.target.value)} />
                    </Field>
                    <div><button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{c.saveDocBtn}</button></div>
                  </form>
                )}
              </div>
            </Disclosure>
          )}

          <div className="mf-card-subtle mf-stack-sm">
            <div className="mf-row-between mf-wrap" style={{ gap: '0.5rem' }}>
              <div>
                <strong><Lock size={14} style={{ verticalAlign: '-2px' }} /> {c.sebHandoffHeading}</strong>
                <div className="mf-hint">{c.sebHandoffHint}</div>
              </div>
              <a
                href={`/api/proxy/engagements/seb/config?projectId=${encodeURIComponent(projectId)}`}
                className="mf-btn mf-btn-secondary mf-btn-sm"
                download
              >
                {c.sebDownloadConfigBtn}
              </a>
            </div>
            <form onSubmit={handleIssueSebHandoff} className="mf-row mf-wrap" style={{ gap: '0.5rem', alignItems: 'flex-end' }}>
              <Field htmlFor={`seb-purpose-${projectId}`} label={c.sebPurposeLabel}>
                <select
                  id={`seb-purpose-${projectId}`}
                  className="mf-select"
                  value={sebPurpose}
                  onChange={(e) => setSebPurpose(e.target.value as 'VAULT_PREVIEW' | 'ASSESSMENT_ROOM' | 'VAULT_ADMIN')}
                >
                  <option value="VAULT_PREVIEW">{c.sebPurposePreview}</option>
                  <option value="ASSESSMENT_ROOM">{c.sebPurposeAssessment}</option>
                  {isOwner && <option value="VAULT_ADMIN">{c.sebPurposeAdmin}</option>}
                </select>
              </Field>
              <Field htmlFor={`seb-ttl-${projectId}`} label={c.sebTtlLabel}>
                <input
                  id={`seb-ttl-${projectId}`}
                  type="number"
                  min={30}
                  max={600}
                  className="mf-input"
                  style={{ maxWidth: 140 }}
                  value={sebTtlSeconds}
                  onChange={(e) => setSebTtlSeconds(Number(e.target.value))}
                />
              </Field>
              <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                {c.sebIssueBtn}
              </button>
            </form>
            {sebHandoff && (
              <div className="mf-stack-sm">
                <div className="mf-row-between mf-wrap" style={{ gap: '0.5rem' }}>
                  <div className="mf-row mf-wrap" style={{ gap: '0.4rem' }}>
                    <Badge tone="success">{c.sebIssuedStatus}</Badge>
                    <span className="mf-hint">
                      {sebHandoff.purpose} · {new Date(sebHandoff.expiresAt).toLocaleString()}
                      {sebHandoff.configKey ? ` · key ${sebHandoff.configKey.slice(0, 12)}…` : ''}
                    </span>
                  </div>
                  <div className="mf-row mf-wrap" style={{ gap: '0.4rem' }}>
                    <a
                      href={sebHandoff.configDownloadPath || `/api/proxy/engagements/seb/config?projectId=${encodeURIComponent(projectId)}`}
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      download
                    >
                      {c.sebDownloadConfigBtn}
                    </a>
                    {sebHandoff.device?.sebSupported !== false && (
                      <a
                        href={sebHandoff.launchUri || `${typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'sebs' : 'seb'}://${typeof window !== 'undefined' ? window.location.host : '127.0.0.1:3000'}${sebHandoff.configDownloadPath || `/api/proxy/engagements/seb/config?projectId=${encodeURIComponent(projectId)}`}`}
                        className="mf-btn mf-btn-primary mf-btn-sm"
                      >
                        {c.sebLaunchLinkLabel}
                      </a>
                    )}
                  </div>
                </div>
                {sebHandoff.device?.sebSupported === false && (
                  <Alert tone="warning">
                    <strong>{c.sebFallbackHeading}:</strong>{' '}
                    {sebHandoff.device.alternative || 'Safe Exam Browser is unavailable on Android/Linux. Request a non-confidential alternative task, supervised session, or deadline extension without penalty.'}
                  </Alert>
                )}
              </div>
            )}
          </div>

          <div className="mf-stack-sm">
            {docs.length === 0 ? (
              <p className="mf-hint">{c.noDocsBody}</p>
            ) : docs.map((d) => (
              <div key={d.id} className="mf-card-subtle mf-stack-sm">
                <div className="mf-row-between mf-wrap" style={{ gap: '0.5rem' }}>
                  <div>
                    <strong>{d.title}</strong> <span className="mf-hint">({d.doc_kind} · {d.revision_label} · {d.page_count}p)</span>
                  </div>
                  <div className="mf-row mf-wrap">
                    {isOwner && folders.length > 1 && (
                      <div className="mf-row" style={{ gap: '0.25rem' }}>
                        <ArrowRightLeft size={13} aria-hidden="true" />
                        <select aria-label={`${c.moveFolderPrefix} ${d.title}`} className="mf-select" style={{ width: 'auto' }} value={d.folder_id} disabled={busy} onChange={(e) => void handleMoveDoc(d.id, e.target.value)}>
                          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                        </select>
                      </div>
                    )}
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void loadVersions(d.id)}>
                      <History size={13} /> {c.revisionsBtn}
                    </button>
                    <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void handleOpenPreview(d.current_version_id)}>
                      <Eye size={14} /> {c.previewBtn}
                    </button>
                  </div>
                </div>
                {versionsByDoc[d.id] && (
                  <div className="mf-stack-sm">
                    {versionsByDoc[d.id].map((v) => (
                      <div key={v.id} className="mf-hint">v{v.versionNumber} · <strong>{v.revisionLabel}</strong> · {v.pageCount}p · <code>{v.sha256Digest.slice(0, 12)}…</code></div>
                    ))}
                    {versionsByDoc[d.id].length >= 2 && (() => {
                      const list = [...versionsByDoc[d.id]].sort((a, b) => a.versionNumber - b.versionNumber);
                      const pair = diffPairByDoc[d.id] ?? {
                        beforeId: list[list.length - 2].id,
                        afterId: list[list.length - 1].id,
                      };
                      const beforeVer = list.find((v) => v.id === pair.beforeId) ?? list[list.length - 2];
                      const afterVer = list.find((v) => v.id === pair.afterId) ?? list[list.length - 1];
                      return (
                        <div className="mf-stack-sm" style={{ marginTop: '0.35rem' }}>
                          <div className="mf-row mf-wrap" style={{ gap: '0.4rem' }}>
                            <span className="mf-hint" style={{ fontWeight: 600 }}>{c.snapshotCompareTitle}</span>
                            <select
                              aria-label={`${c.baseVersionLabel} for ${d.title}`}
                              className="mf-select"
                              style={{ width: 'auto', minHeight: 30, fontSize: '0.78rem' }}
                              value={beforeVer.id}
                              onChange={(e) =>
                                setDiffPairByDoc((prev) => ({
                                  ...prev,
                                  [d.id]: { beforeId: e.target.value, afterId: afterVer.id },
                                }))
                              }
                            >
                              {list.map((v) => (
                                <option key={v.id} value={v.id}>v{v.versionNumber} ({v.revisionLabel})</option>
                              ))}
                            </select>
                            <select
                              aria-label={`${c.targetVersionLabel} for ${d.title}`}
                              className="mf-select"
                              style={{ width: 'auto', minHeight: 30, fontSize: '0.78rem' }}
                              value={afterVer.id}
                              onChange={(e) =>
                                setDiffPairByDoc((prev) => ({
                                  ...prev,
                                  [d.id]: { beforeId: beforeVer.id, afterId: e.target.value },
                                }))
                              }
                            >
                              {list.map((v) => (
                                <option key={v.id} value={v.id}>v{v.versionNumber} ({v.revisionLabel})</option>
                              ))}
                            </select>
                          </div>
                          <TextDiffViewer
                            before={formatVersionSnapshot(beforeVer)}
                            after={formatVersionSnapshot(afterVer)}
                            beforeLabel={`v${beforeVer.versionNumber} (${beforeVer.revisionLabel})`}
                            afterLabel={`v${afterVer.versionNumber} (${afterVer.revisionLabel})`}
                            compact
                          />
                        </div>
                      );
                    })()}
                  </div>
                )}
                {isOwner && (
                  <div className="mf-row mf-wrap">
                    <input
                      aria-label={`${c.revLabelInput} (${d.title})`}
                      className="mf-input"
                      style={{ maxWidth: 140 }}
                      placeholder={c.revLabelPlaceholder}
                      value={revLabelByDoc[d.id] ?? ''}
                      onChange={(e) => setRevLabelByDoc((prev) => ({ ...prev, [d.id]: e.target.value }))}
                    />
                    <input
                      aria-label={`${c.revBodyInput} (${d.title})`}
                      className="mf-input"
                      style={{ flex: 1, minWidth: 180 }}
                      placeholder={c.revBodyPlaceholder}
                      value={revBodyByDoc[d.id] ?? ''}
                      onChange={(e) => setRevBodyByDoc((prev) => ({ ...prev, [d.id]: e.target.value }))}
                    />
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void handleAddRevision(d.id)}>{c.addRevisionBtn}</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'roster' && (
        <div className="mf-stack-sm">
          {isOwner ? (
            members.length === 0 ? <p className="mf-hint">{c.noGrantsBody}</p> : members.map((m) => (
              <div key={m.roleId} className="mf-card-subtle mf-row-between mf-wrap">
                <div>
                  <strong>{m.displayName}</strong>
                  <div className="mf-hint">{m.roleTitle} · {m.department} · {m.accessTier}</div>
                </div>
                <div className="mf-row">
                  <Badge tone={m.status === 'ACTIVE' ? 'success' : 'neutral'}>{m.status}</Badge>
                  {m.status === 'ACTIVE' && (
                    <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleRevokeMember(m.roleId)}>
                      <Trash2 size={13} /> {c.revokeBtn}
                    </button>
                  )}
                </div>
              </div>
            ))
          ) : roster.length === 0 ? (
            <p className="mf-hint">{c.noRosterBody}</p>
          ) : roster.map((r) => (
            <div key={r.memberId} className="mf-card-subtle mf-row-between mf-wrap">
              <div>
                <strong>{r.displayName}</strong>
                <div className="mf-hint">{r.roleTitle} · {r.department} · {r.contactPreference.replaceAll('_', ' ')}</div>
              </div>
              <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status}</Badge>
            </div>
          ))}
        </div>
      )}

      {tab === 'audit' && isOwner && (
        <div className="mf-stack-sm">
          <div className="mf-card-subtle mf-stack-sm">
            <div className="mf-row-between mf-wrap" style={{ gap: '0.5rem' }}>
              <div>
                <strong><KeyRound size={14} style={{ verticalAlign: '-2px' }} /> {c.traceHeading}</strong>
                <div className="mf-hint">{c.traceHint}</div>
              </div>
              <a
                href={`/api/proxy/engagements/seb/config?projectId=${encodeURIComponent(projectId)}`}
                className="mf-btn mf-btn-secondary mf-btn-sm"
                download
              >
                {c.sebDownloadConfigBtn}
              </a>
            </div>
            <form onSubmit={handleRevealTrace} className="mf-row mf-wrap" style={{ gap: '0.5rem', alignItems: 'flex-end' }}>
              <Field htmlFor={`trace-alias-${projectId}`} label={c.traceAliasLabel}>
                <input
                  id={`trace-alias-${projectId}`}
                  type="text"
                  className="mf-input"
                  style={{ minWidth: 240 }}
                  placeholder={c.traceAliasPlaceholder}
                  value={traceAlias}
                  onChange={(e) => setTraceAlias(e.target.value)}
                />
              </Field>
              <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || traceAlias.trim().length < 6}>
                {c.traceSubmitBtn}
              </button>
            </form>
            {traceMfaRequired && (
              <Alert tone="warning">
                <div className="mf-row-between mf-wrap" style={{ gap: '0.5rem' }}>
                  <span><ShieldAlert size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} /> {c.traceMfaPrompt}</span>
                  <Link href="/settings/security" className="mf-btn mf-btn-secondary mf-btn-sm">
                    {c.traceMfaLink}
                  </Link>
                </div>
              </Alert>
            )}
            {traceResult && (
              <div className="mf-stack-sm">
                {traceResult.matches.length === 0 ? (
                  <p className="mf-hint">{c.traceEmptyMatches}</p>
                ) : traceResult.matches.map((m, idx) => (
                  <div key={`${m.traceAlias}-${m.documentVersionId}-${idx}`} className="mf-card-subtle mf-row-between mf-wrap" style={{ gap: '0.5rem' }}>
                    <div>
                      <strong>{m.traceAlias}</strong> · <span>{m.derivativeFormat}</span> · <span>{c.pageWord} {m.pageNumber}</span>
                      <div className="mf-hint">
                        {c.traceViewerPrefix} <code>{m.viewerId}</code> · {new Date(m.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <Badge tone={m.lockdownVerified ? 'success' : 'neutral'}>
                      {m.lockdownVerified ? c.traceLockdownVerified : c.traceLockdownUnverified}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
          {audit.length === 0 ? (
            <p className="mf-hint">{c.noAuditBody}</p>
          ) : audit.map((a) => (
            <div key={a.id} className="mf-card-subtle mf-row-between mf-wrap" style={{ gap: '0.5rem' }}>
              <div>
                <strong>{a.action}</strong> <span className="mf-hint">{a.reason}</span>
                <div className="mf-hint">#{a.seq} · {new Date(a.createdAt).toLocaleString()} · <code>{a.entryHash.slice(0, 12)}…</code></div>
              </div>
              <Badge tone={a.result === 'ALLOW' ? 'success' : a.result === 'HOLD' ? 'warning' : 'danger'}>{a.result}</Badge>
            </div>
          ))}
        </div>
      )}

      {tab === 'policy' && <VaultPolicyGate projectId={projectId} isOwner={isOwner} />}
      {tab === 'assets' && <VaultAssetUploader projectId={projectId} isOwner={isOwner} />}
      {tab === 'board' && <VaultNodeBoard projectId={projectId} isOwner={isOwner} />}
      {tab === 'workflow' && <VaultWorkflowAndOps projectId={projectId} isOwner={isOwner} />}
    </div>
  );
}
