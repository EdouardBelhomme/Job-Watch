/**
 * Score par mots-clés (étage 2 du filtrage, sans IA).
 *
 * Les motifs s'appliquent à un texte normalisé : minuscules et sans accents
 * (« développeur » → « developpeur », « säljare » → « saljare », « år » → « ar »).
 * Écrire les motifs sans accents.
 */

export interface Rule {
  label: string;
  pattern: RegExp;
  weight: number;
  /** 'title' : intitulé seul. 'any' : intitulé + description. */
  scope: 'title' | 'any';
}

export interface FlagRule {
  flag: string;
  pattern: RegExp;
}

/** Intitulés hors sujet : l'offre est écartée, quel que soit son score. */
export const titleExclusions: RegExp[] = [
  // Métiers non techniques
  /\b(commercial|commerciale|business developer|sales|saljare|account (manager|executive))\b/,
  /\b(marketing|community manager|seo|redacteur)\b/,
  /\b(recruteur|recruiter|rekryterare|talent acquisition|rh)\b/,
  /\b(comptable|juriste|support client|kundtjanst|helpdesk)\b/,
  // Pas un premier CDI
  /\b(alternance|alternant|apprenti|apprentissage|stage|stagiaire|internship|intern|praktik|exjobb|freelance|konsultuppdrag)\b/,
  // Trop loin du poste de développeur
  /\b(directeur|director|head of|cto|vp|chef de projet|product owner|scrum master|projektledare)\b/,
];

export const rules: Rule[] = [
  // --- Stack principale ---
  { label: 'TypeScript', pattern: /\btypescript\b/, weight: 4, scope: 'any' },
  { label: 'React', pattern: /\breact(\.?js)?\b/, weight: 4, scope: 'any' },
  { label: 'Node.js', pattern: /\bnode(\.?js)?\b/, weight: 4, scope: 'any' },
  { label: 'Next.js', pattern: /\bnext\.?js\b/, weight: 2, scope: 'any' },
  { label: 'JavaScript', pattern: /\bjavascript\b/, weight: 2, scope: 'any' },
  { label: 'NestJS / Express', pattern: /\b(nest\.?js|express(\.js)?)\b/, weight: 1, scope: 'any' },

  // --- Intitulé du poste ---
  { label: 'Full-stack', pattern: /\bfull[\s-]?stack\b/, weight: 4, scope: 'title' },
  { label: 'Front / back', pattern: /\b(front|back)[\s-]?end\b/, weight: 3, scope: 'title' },
  {
    label: 'Développeur',
    pattern: /\b(developpeur|developpeuse|developer|utvecklare|software engineer|ingenieur logiciel|programmerare)\b/,
    weight: 2,
    scope: 'title',
  },
  { label: 'Web', pattern: /\bweb\b/, weight: 1, scope: 'title' },

  // --- Niveau ---
  {
    label: 'Junior / débutant accepté',
    pattern: /\b(junior|debutant|jeune diplome|premier emploi|first job|entry[\s-]level|graduate|new grad|nyexaminerad|nyexad|trainee)\b/,
    weight: 4,
    scope: 'any',
  },
  { label: 'Senior', pattern: /\b(senior|confirme|experimente|expert|lead|principal|staff|architecte|architect|arkitekt)\b/, weight: -6, scope: 'title' },
  { label: 'Senior (description)', pattern: /\b(senior|lead developer|tech lead)\b/, weight: -2, scope: 'any' },
  { label: '5 ans et plus demandés', pattern: /\b([5-9]|1\d)\s*\+?\s*(ans|annees|years|ars?)\b/, weight: -4, scope: 'any' },

  // --- Profil : besoins utilisateurs + développement ---
  {
    label: 'Proche du produit / des utilisateurs',
    pattern: /\b(product engineer|besoins? (des )?utilisateurs?|user needs|ux|product[\s-]minded|orientee? produit|anvandarbehov)\b/,
    weight: 2,
    scope: 'any',
  },

  // --- Mode de travail : sur site ou hybride, pas de télétravail complet ---
  { label: 'Hybride', pattern: /\b(hybride|hybrid|teletravail partiel|hybridarbete)\b/, weight: 1, scope: 'any' },
  {
    label: 'Télétravail complet',
    pattern: /\b(full[\s-]?remote|fully remote|100\s?% (remote|teletravail|distans)|teletravail (complet|total)|remote[\s-]first|helt pa distans)\b/,
    weight: -5,
    scope: 'any',
  },

  // --- Langue (Stockholm) : anglais bienvenu, suédois courant pénalisé mais pas exclu ---
  { label: 'Anglais comme langue de travail', pattern: /\b(english[\s-]speaking|working language is english|fluent in english|engelska)\b/, weight: 1, scope: 'any' },
  {
    label: 'Suédois courant demandé',
    pattern: /\b(flytande (i )?svenska|svenska i tal och skrift|goda kunskaper i svenska|fluent (in )?swedish|swedish is (required|a must)|obehindrat (i )?svenska)\b/,
    weight: -4,
    scope: 'any',
  },

  // --- Technos non maîtrisées : pénalisées, jamais exclues ---
  { label: 'Poste centré Django / Python', pattern: /\b(django|python)\b/, weight: -5, scope: 'title' },
  { label: 'Poste centré Swift / iOS', pattern: /\b(swift|ios)\b/, weight: -5, scope: 'title' },
  {
    label: 'Poste centré autre techno',
    pattern: /\b(java|php|symfony|laravel|dotnet|cobol|sap|salesforce|android|kotlin|ruby|golang|rust|embarque|embedded|data engineer|data scientist|devops|sre|qa|testeur|testare)\b|\.net\b|\bc(#|\+\+)/,
    weight: -5,
    scope: 'title',
  },
  { label: 'Django', pattern: /\bdjango\b/, weight: -1, scope: 'any' },
  { label: 'Swift', pattern: /\bswift\b/, weight: -1, scope: 'any' },
];

/** Étiquettes affichées dans le mail, sans effet sur le score. */
export const flagRules: FlagRule[] = [
  { flag: 'suédois requis', pattern: /\b(flytande (i )?svenska|svenska i tal och skrift|goda kunskaper i svenska|fluent (in )?swedish|swedish is (required|a must)|obehindrat (i )?svenska)\b/ },
  { flag: 'télétravail complet', pattern: /\b(full[\s-]?remote|fully remote|100\s?% (remote|teletravail|distans)|teletravail (complet|total)|helt pa distans)\b/ },
  { flag: 'hybride', pattern: /\b(hybride|hybrid|hybridarbete)\b/ },
  { flag: 'ESN / consulting', pattern: /\b(esn|ssii|societe de (conseil|services)|chez (nos|le) clients?|konsult(bolag|uppdrag)?|consultant)\b/ },
];

/** Seuils des trois blocs du mail. En dessous de `limite`, l'offre n'est pas envoyée. */
export const thresholds = {
  top: 10,
  aRegarder: 5,
  limite: 1,
};
