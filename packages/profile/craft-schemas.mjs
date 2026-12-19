import { sanitizeLinks } from './profiles.mjs';

const DEPARTMENT_FIELDS = {
  above_the_line: [
    { key: 'formats', label: 'Formats (feature, short, doc, series)', type: 'list', maxLength: 160 },
    { key: 'genres', label: 'Genres / Tone', type: 'list', maxLength: 160 },
    { key: 'budgetTier', label: 'Budget tier experience (self-reported)', type: 'text', maxLength: 80 },
    { key: 'reelUrl', label: 'Sample / treatment / deck URL (HTTPS)', type: 'url', maxLength: 300 },
    { key: 'guildNote', label: 'Guild / union membership (optional)', type: 'text', maxLength: 120 },
  ],
  production_office: [
    { key: 'schedulingTools', label: 'Scheduling / budgeting software', type: 'list', maxLength: 160 },
    { key: 'shootScale', label: 'Crew size managed (self-reported)', type: 'text', maxLength: 80 },
    { key: 'regionalPermits', label: 'Regions / permit experience', type: 'list', maxLength: 160 },
    { key: 'travelReady', label: 'Open to travel shoots', type: 'boolean', maxLength: 16 },
    { key: 'guildNote', label: 'Association / affiliation (optional)', type: 'text', maxLength: 120 },
  ],
  casting_acting: [
    { key: 'playingAgeRange', label: 'Playing age range (e.g. 22-30)', type: 'text', maxLength: 40 },
    { key: 'accentsDialects', label: 'Languages / accents / dialects', type: 'list', maxLength: 180 },
    { key: 'specialSkills', label: 'Performance skills (dance, combat, driving)', type: 'list', maxLength: 200 },
    { key: 'reelUrl', label: 'Showreel / self-tape URL (HTTPS)', type: 'url', maxLength: 300 },
    { key: 'voiceSampleUrl', label: 'Voice / dialogue sample URL (HTTPS)', type: 'url', maxLength: 300 },
  ],
  directing_onset: [
    { key: 'shootFormats', label: 'Shoot formats (multi-cam, outdoor, night)', type: 'list', maxLength: 160 },
    { key: 'tools', label: 'Call-sheet / stripboard / continuity tools', type: 'list', maxLength: 160 },
    { key: 'languages', label: 'Set calling languages', type: 'list', maxLength: 120 },
    { key: 'sampleUrl', label: 'Sample breakdown / log URL (HTTPS)', type: 'url', maxLength: 300 },
  ],
  camera_dit: [
    { key: 'cameraSystems', label: 'Camera systems operated / owned', type: 'list', maxLength: 200 },
    { key: 'lensPackages', label: 'Lens packages / optics experience', type: 'text', maxLength: 180 },
    { key: 'workflowTools', label: 'DIT / LUT / offload workflow', type: 'text', maxLength: 160 },
    { key: 'reelUrl', label: 'Cinematography / camera reel URL (HTTPS)', type: 'url', maxLength: 300 },
    { key: 'dayRateNotes', label: 'Availability / rate notes (private by default)', type: 'text', maxLength: 140 },
  ],
  lighting_grip: [
    { key: 'lightingPackage', label: 'Lighting / grip package owned or operated', type: 'list', maxLength: 200 },
    { key: 'powerRating', label: 'Generator / power distribution experience', type: 'text', maxLength: 120 },
    { key: 'riggingCerts', label: 'Rigging / safety certs (self-reported)', type: 'text', maxLength: 160 },
    { key: 'sampleUrl', label: 'Lighting setup / lookbook URL (HTTPS)', type: 'url', maxLength: 300 },
  ],
  art_design: [
    { key: 'specialties', label: 'Build / set / prop specialties', type: 'list', maxLength: 200 },
    { key: 'designTools', label: 'CAD / SketchUp / Blender / drafting tools', type: 'list', maxLength: 160 },
    { key: 'periodExperience', label: 'Period / contemporary styles', type: 'list', maxLength: 160 },
    { key: 'reelUrl', label: 'Lookbook / portfolio URL (HTTPS)', type: 'url', maxLength: 300 },
  ],
  costume_hair_makeup: [
    { key: 'specialties', label: 'Styling / period / SFX prosthetics focus', type: 'list', maxLength: 200 },
    { key: 'kitSummary', label: 'Personal kit summary (optional)', type: 'text', maxLength: 160 },
    { key: 'languages', label: 'Regional attire / cultural specialties', type: 'list', maxLength: 160 },
    { key: 'reelUrl', label: 'Portfolio / lookbook URL (HTTPS)', type: 'url', maxLength: 300 },
  ],
  production_sound: [
    { key: 'recorderKit', label: 'Recorder / mixer kit', type: 'text', maxLength: 160 },
    { key: 'wirelessChannels', label: 'Wireless lav channels / timecode gear', type: 'text', maxLength: 120 },
    { key: 'environments', label: 'Environments (sync dialogue, outdoor, vehicle)', type: 'list', maxLength: 160 },
    { key: 'reelUrl', label: 'Audio stem / sample URL (HTTPS)', type: 'url', maxLength: 300 },
    { key: 'dayRateNotes', label: 'Kit / day-rate notes (private by default)', type: 'text', maxLength: 140 },
  ],
  stunts_sfx: [
    { key: 'disciplines', label: 'Action / stunt / practical SFX categories', type: 'list', maxLength: 200 },
    { key: 'safetyCerts', label: 'Safety / rigging certifications (self-reported)', type: 'text', maxLength: 180 },
    { key: 'insuranceNote', label: 'Coverage / jurisdiction notes (private by default)', type: 'text', maxLength: 160 },
    { key: 'reelUrl', label: 'Action / SFX reel URL (HTTPS)', type: 'url', maxLength: 300 },
  ],
  post_vfx_color: [
    { key: 'software', label: 'NLE / DCC / DAW software (Resolve, Avid, Nuke, Pro Tools)', type: 'list', maxLength: 200 },
    { key: 'pipeline', label: 'Color / ACES / codec / delivery pipeline', type: 'text', maxLength: 160 },
    { key: 'suiteSpecs', label: 'Remote suite / calibrated monitor specs', type: 'text', maxLength: 160 },
    { key: 'reelUrl', label: 'Breakdown / showreel URL (HTTPS)', type: 'url', maxLength: 300 },
    { key: 'dayRateNotes', label: 'Availability / rate notes (private by default)', type: 'text', maxLength: 140 },
  ],
};

export const CRAFT_DEPARTMENTS = [
  { id: 'above_the_line', label: { en: 'Above-the-Line & Writing', te: 'ప్రధాన సృజనాత్మక & రచన', hi: 'प्रमुख रचनात्मक एवं लेखन' } },
  { id: 'production_office', label: { en: 'Production & Office', te: 'ప్రొడక్షన్ & కార్యాలయం', hi: 'प्रोडक्शन एवं कार्यालय' } },
  { id: 'casting_acting', label: { en: 'Casting & Acting', te: 'కాస్టింగ్ & నటన', hi: 'कास्टिंग एवं अभिनय' } },
  { id: 'directing_onset', label: { en: 'Directing (On-Set)', te: 'దర్శకత్వం (సెట్‌లో)', hi: 'निर्देशन (सेट पर)' } },
  { id: 'camera_dit', label: { en: 'Camera & DIT', te: 'కెమెరా & డిఐటి', hi: 'कैमरा एवं डीआईटी' } },
  { id: 'lighting_grip', label: { en: 'Lighting & Grip', te: 'లైటింగ్ & గ్రిప్', hi: 'लाइटिंग एवं ग्रिप' } },
  { id: 'art_design', label: { en: 'Art & Production Design', te: 'కళ & ప్రొడక్షన్ డిజైన్', hi: 'कला एवं प्रोडक्शन डिज़ाइन' } },
  { id: 'costume_hair_makeup', label: { en: 'Costume, Hair & Makeup', te: 'కాస్ట్యూమ్, హెయిర్ & మేకప్', hi: 'कॉस्ट्यूम, हेयर एवं मेकअप' } },
  { id: 'production_sound', label: { en: 'Production Sound', te: 'ప్రొడక్షన్ సౌండ్', hi: 'प्रोडक्शन साउंड' } },
  { id: 'stunts_sfx', label: { en: 'Stunts & Practical SFX', te: 'స్టంట్స్ & ప్రాక్టికల్ ఎస్ఎఫ్ఎక్స్', hi: 'स्टंट्स एवं प्रैक्टिकल एसएफएक्स' } },
  { id: 'post_vfx_color', label: { en: 'Post, VFX, Sound Post & Color', te: 'పోస్ట్, విఎఫ్ఎక్స్ & కలర్', hi: 'पोस्ट, वीएफएक्स एवं कलर' } },
];

const RAW_ROLES = [
  // 1. Above-the-Line & Writing (5)
  ['director', 'above_the_line', 'Director', 'దర్శకుడు', 'निर्देशक', ['filmmaker', 'helmer']],
  ['executive_producer', 'above_the_line', 'Executive Producer', 'ఎగ్జిక్యూటివ్ ప్రొడ్యూసర్', 'एग्ज़ीक्यूटिव प्रोड्यूसर', ['ep']],
  ['producer', 'above_the_line', 'Producer', 'నిర్మాత', 'निर्माता', ['creative producer']],
  ['line_producer', 'above_the_line', 'Line Producer', 'లైన్ ప్రొడ్యూసర్', 'लाइन प्रोड्यूसर', ['lp']],
  ['screenwriter', 'above_the_line', 'Screenwriter / Dialogue Writer', 'స్క్రీన్ రైటర్', 'पटकथा लेखक', ['writer', 'dialogue']],
  // 2. Production & Office (4)
  ['upm', 'production_office', 'Unit Production Manager', 'యూనిట్ ప్రొడక్షన్ మేనేజర్', 'यूनिट प्रोडक्शन मैनेजर', ['upm', 'production manager']],
  ['production_coordinator', 'production_office', 'Production Coordinator', 'ప్రొడక్షన్ కోఆర్డినేటర్', 'प्रोडक्शन कोऑर्डिनेटर', ['coordinator']],
  ['production_accountant', 'production_office', 'Production Accountant', 'ప్రొడక్షన్ అకౌంటెంట్', 'प्रोडक्शन अकाउंटेंट', ['accounting']],
  ['production_assistant', 'production_office', 'Production Assistant', 'ప్రొడక్షన్ అసిస్టెంట్', 'प्रोडक्शन असिस्टेंट', ['pa', 'runner']],
  // 3. Casting & Acting (6)
  ['casting_director', 'casting_acting', 'Casting Director', 'కాస్టింగ్ డైరెక్టర్', 'कास्टिंग डायरेक्टर', ['cd']],
  ['casting_associate', 'casting_acting', 'Casting Associate', 'కాస్టింగ్ అసోసియేట్', 'कास्टिंग एसोसिएट', ['audition']],
  ['actor', 'casting_acting', 'Actor / Performer', 'నటుడు / నటి', 'अभिनेता / अभिनेत्री', ['lead', 'cast', 'talent']],
  ['character_actor', 'casting_acting', 'Character / Supporting Actor', 'క్యారెక్టర్ ఆర్టిస్ట్', 'चरित्र अभिनेता', ['supporting']],
  ['background_artist', 'casting_acting', 'Background / Extras Artist', 'ఎక్స్‌ట్రా ఆర్టిస్ట్', 'बैकग्राउंड कलाकार', ['extras']],
  ['voice_artist', 'casting_acting', 'Voice / Dubbing Artist', 'డబ్బింగ్ ఆర్టిస్ట్', 'वॉयस / डबिंग कलाकार', ['dubbing', 'vo']],
  // 4. Directing (On-Set) (3)
  ['first_ad', 'directing_onset', '1st Assistant Director', 'మొదటి సహాయ దర్శకుడు', 'प्रथम सहायक निर्देशक', ['1st ad']],
  ['second_ad', 'directing_onset', '2nd Assistant Director', 'రెండవ సహాయ దర్శకుడు', 'द्वितीय सहायक निर्देशक', ['2nd ad']],
  ['script_supervisor', 'directing_onset', 'Script Supervisor', 'స్క్రిప్ట్ సూపర్‌వైజర్', 'स्क्रिप्ट सुपरवाइज़र', ['continuity']],
  // 5. Camera & DIT (6)
  ['cinematographer', 'camera_dit', 'Cinematographer / DP', 'సినిమాటోగ్రాఫర్', 'सिनेमैटोग्राफर / डीपी', ['dp', 'dop']],
  ['camera_operator', 'camera_dit', 'Camera Operator', 'కెమెరా ఆపరేటర్', 'कैमरा ऑपरेटर', ['cam op']],
  ['first_ac', 'camera_dit', '1st AC / Focus Puller', 'ఫోకస్ పుల్లర్', 'फोकस पुलर', ['1st ac']],
  ['second_ac', 'camera_dit', '2nd AC / Clapper Loader', 'క్లాపర్ లోడర్', 'क्लैपर लोडर', ['2nd ac', 'slate']],
  ['steadicam_drone_op', 'camera_dit', 'Steadicam / Drone Operator', 'స్టెడీక్యామ్ / డ్రోన్ ఆపరేటర్', 'स्टेडीकैम / ड्रोन ऑपरेटर', ['gimbal', 'drone']],
  ['dit', 'camera_dit', 'Digital Imaging Technician (DIT)', 'డిఐటి టెక్నీషియన్', 'डीआईटी तकनीशियन', ['data wrangler']],
  // 6. Lighting & Grip (5)
  ['gaffer', 'lighting_grip', 'Gaffer (Chief Lighting Tech)', 'గ్యాఫర్', 'गैफर', ['lighting chief']],
  ['best_boy_electric', 'lighting_grip', 'Best Boy Electric', 'బెస్ట్ బాయ్ ఎలక్ట్రిక్', 'बेस्ट बॉय इलेक्ट्रिक', ['electric']],
  ['electrician', 'lighting_grip', 'Set Electrician / Lamp Op', 'సెట్ ఎలక్ట్రీషియన్', 'सेट इलेक्ट्रीशियन', ['lamp op']],
  ['key_grip', 'lighting_grip', 'Key Grip', 'కీ గ్రిప్', 'की ग्रिप', ['grip']],
  ['dolly_rigging_grip', 'lighting_grip', 'Dolly / Rigging Grip', 'డాలీ / రిగ్గింగ్ గ్రిప్', 'डॉली / रिगिंग ग्रिप', ['dolly', 'rigging']],
  // 7. Art & Production Design (5)
  ['production_designer', 'art_design', 'Production Designer', 'ప్రొడక్షన్ డిజైనర్', 'प्रोडक्शन डिज़ाइनर', ['pd']],
  ['art_director', 'art_design', 'Art Director', 'ఆర్ట్ డైరెక్టర్', 'आर्ट डायरेक्टर', ['art']],
  ['set_decorator', 'art_design', 'Set Decorator', 'సెట్ డెకరేటర్', 'सेट डेकोरेटर', ['set dressing']],
  ['prop_master', 'art_design', 'Property Master', 'ప్రాప్ మాస్టర్', 'प्रॉप मास्टर', ['props']],
  ['concept_artist', 'art_design', 'Concept / Storyboard Artist', 'స్టోరీబోర్డ్ ఆర్టిస్ట్', 'स्टोरीबोर्ड कलाकार', ['storyboard']],
  // 8. Costume, Hair & Makeup (5)
  ['costume_designer', 'costume_hair_makeup', 'Costume Designer', 'కాస్ట్యూమ్ డిజైనర్', 'कॉस्ट्यूम डिज़ाइनर', ['wardrobe']],
  ['wardrobe_supervisor', 'costume_hair_makeup', 'Wardrobe Supervisor', 'వార్డ్‌రోబ్ సూపర్‌వైజర్', 'वार्डरोब सुपरवाइज़र', ['costume']],
  ['key_makeup', 'costume_hair_makeup', 'Key Makeup Artist', 'కీ మేకప్ ఆర్టిస్ట్', 'प्रमुख मेकअप कलाकार', ['mua']],
  ['hair_stylist', 'costume_hair_makeup', 'Key Hair Stylist', 'హెయిర్ స్టైలిస్ట్', 'हेयर स्टाइलिस्ट', ['hair']],
  ['sfx_makeup', 'costume_hair_makeup', 'Prosthetics / SFX Makeup Artist', 'ప్రోస్తెటిక్స్ మేకప్', 'प्रोस्थेटिक्स मेकअप', ['prosthetics']],
  // 9. Production Sound (3)
  ['sound', 'production_sound', 'Sound (Production Sound Mixer)', 'సౌండ్ మిక్సర్', 'साउंड मिक्सर', ['sound mixer', 'location sound']],
  ['boom_operator', 'production_sound', 'Boom Operator', 'బూమ్ ఆపరేటర్', 'बूम ऑपरेटर', ['boom']],
  ['sound_utility', 'production_sound', 'Utility Sound Technician', 'సౌండ్ టెక్నీషియన్', 'यूटिलिटी साउंड तकनीशियन', ['cable wrangler']],
  // 10. Stunts & Practical SFX (3)
  ['stunt_coordinator', 'stunts_sfx', 'Stunt Coordinator / Fight Master', 'స్టంట్ కోఆర్డినేటర్', 'स्टंट कोऑर्डिनेटर', ['fight master', 'action']],
  ['stunt_performer', 'stunts_sfx', 'Stunt Performer / Double', 'స్టంట్ పెర్ఫార్మర్', 'स्टंट कलाकार', ['double']],
  ['practical_sfx', 'stunts_sfx', 'Practical SFX Supervisor', 'ప్రాక్టికల్ ఎస్ఎఫ్ఎక్స్', 'प्रैक्टिकल एसएफएक्स', ['pyro', 'rain']],
  // 11. Post-Production, VFX, Sound Post & Color (10)
  ['editor', 'post_vfx_color', 'Film Editor', 'ఎడిటర్', 'फिल्म एडिटर', ['editing', 'cut']],
  ['assistant_editor', 'post_vfx_color', 'Assistant Editor', 'అసిస్టెంట్ ఎడిటర్', 'सहायक एडिटर', ['ae', 'proxy']],
  ['post_supervisor', 'post_vfx_color', 'Post-Production Supervisor', 'పోస్ట్ సూపర్‌వైజర్', 'पोस्ट सुपरवाइज़र', ['post']],
  ['vfx_supervisor', 'post_vfx_color', 'VFX Supervisor', 'విఎఫ్ఎక్స్ సూపర్‌వైజర్', 'वीएफएक्स सुपरवाइज़र', ['vfx']],
  ['vfx_compositor', 'post_vfx_color', 'VFX Compositor / 3D / Roto', 'విఎఫ్ఎక్స్ ఆర్టిస్ట్', 'वीएफएक्स कलाकार', ['roto', 'cgi', 'comp']],
  ['supervising_sound_editor', 'post_vfx_color', 'Supervising Sound Editor', 'సౌండ్ ఎడిటర్', 'साउंड एडिटर', ['sound design']],
  ['dialogue_adr_editor', 'post_vfx_color', 'Dialogue / ADR Editor', 'డైలాగ్ / ఏడీఆర్ ఎడిటర్', 'डायलॉग / एडीआर एडिटर', ['adr']],
  ['foley_artist', 'post_vfx_color', 'Foley Artist', 'ఫోలీ ఆర్టిస్ట్', 'फोली कलाकार', ['foley']],
  ['rerecording_mixer', 'post_vfx_color', 'Re-Recording Mixer', 'రీ-రికార్డింగ్ మిక్సర్', 'री-रिकॉर्डिंग मिक्सर', ['atmos', 'mix']],
  ['colorist', 'post_vfx_color', 'DI Colorist', 'కలరిస్ట్', 'कलरिस्ट', ['di', 'grading']],
];

export const CRAFT_TAXONOMY = RAW_ROLES.map(([id, department, en, te, hi, aliases]) => ({
  id,
  department,
  label: en,
  localizedLabels: { en, te, hi },
  aliases,
  fields: DEPARTMENT_FIELDS[department].map(f => ({ ...f, defaultPublic: false })),
}));

const BY_ID = new Map(CRAFT_TAXONOMY.map(c => [c.id, c]));

export function getCraftById(id) {
  return BY_ID.get(id) ?? null;
}

/**
 * Validates department-specific attributes against the craft's strict allowlist.
 * Defaults all fields to PRIVATE unless explicitly listed in publicFields.
 */
export function validateCraftAttributes(craftId, rawAttributes = {}, rawPublicFields = []) {
  const craft = getCraftById(craftId);
  if (!craft) throw new Error('INVALID_CRAFT');
  if (!rawAttributes || Array.isArray(rawAttributes) || typeof rawAttributes !== 'object') {
    throw new Error('INVALID_CRAFT_ATTRIBUTES');
  }

  const schemaByKey = new Map(craft.fields.map(f => [f.key, f]));
  const attributes = {};

  for (const [key, value] of Object.entries(rawAttributes)) {
    const def = schemaByKey.get(key);
    if (!def) throw new Error('UNKNOWN_CRAFT_FIELD');
    if (value === undefined || value === null || value === '') continue;

    if (def.type === 'list') {
      const items = Array.isArray(value) ? value : String(value).split(',');
      const cleaned = [...new Set(items.map(v => String(v).trim()).filter(Boolean))];
      if (cleaned.join(', ').length > def.maxLength) throw new Error('CRAFT_FIELD_TOO_LONG');
      if (cleaned.length > 0) attributes[key] = cleaned;
    } else if (def.type === 'url') {
      const safe = sanitizeLinks([value])[0];
      if (safe.length > def.maxLength) throw new Error('CRAFT_FIELD_TOO_LONG');
      attributes[key] = safe;
    } else if (def.type === 'boolean') {
      attributes[key] = Boolean(value);
    } else {
      const text = String(value).trim();
      if (text.length > def.maxLength) throw new Error('CRAFT_FIELD_TOO_LONG');
      if (text) attributes[key] = text;
    }
  }

  const allowedPublic = Array.isArray(rawPublicFields) ? rawPublicFields : [];
  const publicFields = [];
  for (const key of allowedPublic) {
    if (!schemaByKey.has(key)) throw new Error('UNKNOWN_CRAFT_FIELD');
    if (!publicFields.includes(key)) publicFields.push(key);
  }

  return { craftId, department: craft.department, attributes, publicFields };
}

export function projectPublicCraftAttributes(attributes = {}, publicFields = []) {
  const allowed = new Set(Array.isArray(publicFields) ? publicFields : []);
  const out = {};
  for (const [key, value] of Object.entries(attributes || {})) {
    if (allowed.has(key)) out[key] = value;
  }
  return out;
}
