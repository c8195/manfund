const PERSONA_SECTIONS = {
  actor: ['credits', 'showreel', 'headshots'],
  producer: ['productions', 'casting_calls', 'team'],
  editor: ['showreel', 'tools', 'languages'],
  sound: ['equipment', 'showreel', 'languages'],
};

export function sanitizeLinks(links = []) {
  return links.map(raw => {
    const str = String(raw || '').trim();
    let parsed;
    try {
      parsed = new URL(str);
    } catch {
      throw new Error('UNSAFE_LINK_SCHEME');
    }
    if (parsed.username || parsed.password || !['https:', 'http:'].includes(parsed.protocol)) {
      throw new Error('UNSAFE_LINK_SCHEME');
    }
    return parsed.toString();
  });
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
}

/**
 * Multi-persona professional profile store with strict public/private projections (MF-019..MF-022).
 */
export function createProfileStore() {
  const profiles = new Map();
  const crafts = new Map();
  const skillsByAccount = new Map();

  function requireProfile(accountId) {
    const p = profiles.get(accountId);
    if (!p) throw new Error('PROFILE_NOT_FOUND');
    return p;
  }

  return {
    createProfile({
      accountId,
      stageName,
      legalName = '',
      pronouns = null,
      bio = '',
      phone = '',
      exactLocation = '',
      availabilityNotes = '',
      personas = ['actor'],
      ownedProductions = [],
      links = [],
      visibility = {},
    }) {
      const safeLinks = sanitizeLinks(links);
      const profile = {
        accountId,
        stageName: String(stageName || '').trim(),
        legalName: String(legalName || ''),
        pronouns: pronouns ? String(pronouns).trim() : null,
        bio: String(bio || '').trim(),
        phone: String(phone || ''),
        exactLocation: String(exactLocation || ''),
        availabilityNotes: String(availabilityNotes || ''),
        personas: [...new Set(personas)],
        activePersona: personas[0] ?? 'actor',
        ownedProductions: new Set(ownedProductions),
        links: safeLinks,
        visibility: {
          stageName: 'PUBLIC',
          pronouns: 'PUBLIC',
          bio: visibility.bio ?? 'PRIVATE',
          phone: 'PRIVATE',
          exactLocation: 'PRIVATE',
          availabilityNotes: 'PRIVATE',
          legalName: 'PRIVATE',
          links: visibility.links ?? 'PUBLIC',
        },
      };
      profiles.set(accountId, profile);
      return this.getPublicBundle(accountId);
    },

    switchPersona({ accountId, persona }) {
      const p = requireProfile(accountId);
      if (!p.personas.includes(persona)) throw new Error('PERSONA_NOT_ASSIGNED');
      p.activePersona = persona;
      return { accountId, activePersona: persona, sections: [...(PERSONA_SECTIONS[persona] ?? ['overview'])] };
    },

    assertCanViewApplications({ accountId, productionId }) {
      const p = requireProfile(accountId);
      if (!p.ownedProductions.has(productionId)) throw new Error('PRODUCTION_FORBIDDEN');
      return true;
    },

    setFieldVisibility({ accountId, field, visibility }) {
      const p = requireProfile(accountId);
      if (['legalName', 'phone', 'exactLocation'].includes(field) && visibility === 'PUBLIC') {
        throw new Error('FIELD_RESTRICTED_PRIVATE');
      }
      if (!['PUBLIC', 'PRIVATE'].includes(visibility)) throw new Error('INVALID_VISIBILITY');
      p.visibility[field] = visibility;
    },

    updateLinks({ accountId, links }) {
      const p = requireProfile(accountId);
      p.links = sanitizeLinks(links);
      return [...p.links];
    },

    getPublicBundle(accountId) {
      const p = requireProfile(accountId);
      const json = {
        accountId: p.accountId,
        stageName: p.stageName,
        pronouns: p.pronouns,
        ...(p.visibility.bio === 'PUBLIC' ? { bio: p.bio } : {}),
        ...(p.visibility.links === 'PUBLIC' ? { links: [...p.links] } : {}),
      };
      const snippet = [json.stageName, json.bio ?? ''].filter(Boolean).join(' — ');
      const meta = { title: json.stageName, description: json.bio ?? '' };
      const cachedCard = { id: p.accountId, title: json.stageName, snippet };
      const html = `<article><h1>${escapeHtml(json.stageName)}</h1>${json.bio ? `<p>${escapeHtml(json.bio)}</p>` : ''}</article>`;
      return { json, html, snippet, meta, cachedCard };
    },

    registerCraft({ id, label }) {
      crafts.set(id, { id, label: String(label) });
    },

    renameCraft({ id, label }) {
      const c = crafts.get(id);
      if (!c) throw new Error('CRAFT_NOT_FOUND');
      c.label = String(label);
    },

    setSkillsAndLanguages({ accountId, craftIds = [], languages = [] }) {
      const uniqueCrafts = [...new Set(craftIds.filter(id => crafts.has(id)))];
      const uniqueLangs = [...new Set(languages.map(l => String(l).trim().toLowerCase()).filter(Boolean))];
      skillsByAccount.set(accountId, { craftIds: uniqueCrafts, languages: uniqueLangs });
    },

    getSkillsAndLanguages(accountId) {
      const s = skillsByAccount.get(accountId) ?? { craftIds: [], languages: [] };
      return {
        craftIds: [...s.craftIds],
        craftLabels: s.craftIds.map(id => crafts.get(id)?.label ?? id),
        languages: [...s.languages],
      };
    },
  };
}
