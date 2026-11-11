/**
 * Score par mots-clés (étage 2 du filtrage, sans IA).
 *
 * Les motifs s'appliquent à un texte normalisé : minuscules et sans accents
 * (« développeur » → « developpeur », « säljare » → « saljare », « år » → « ar »).
 * Écrire les motifs sans accents.
 *
 * Le suédois colle les mots (« Frontendutvecklare », « Lösningsarkitekt », « Javautvecklare ») :
 * les motifs d'intitulé concernés n'exigent donc pas de limite de mot autour de utvecklare,
 * frontend, backend, fullstack et arkitekt.
 */

/**
 * Rôle d'une règle au-delà de son poids (appliqué dans src/score.ts) :
 *  - 'entry'            : règle de stack ou intitulé de développeur. Une offre qui n'en déclenche
 *                         aucune n'est jamais retenue, quel que soit son score.
 *  - 'junior'           : bonus annulé s'il ne vient que de la description et que l'intitulé est senior.
 *  - 'senior-title'     : intitulé senior, lead ou architecte. Plafonne l'offre au bloc « Limite ».
 *  - 'other-tech-title' : intitulé centré sur une techno non maîtrisée. Plafonne aussi au bloc « Limite ».
 */
export type RuleRole = 'entry' | 'junior' | 'senior-title' | 'other-tech-title';

export interface Rule {
  label: string;
  pattern: RegExp;
  weight: number;
  /** 'title' : intitulé seul. 'any' : intitulé + description. */
  scope: 'title' | 'any';
  role?: RuleRole;
  /** Étiquette affichée dans le mail quand la règle s'applique (stack, niveau). */
  tag?: string;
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

/** « Java », « Android »… suivis ou non de « utvecklare » collé (Javautvecklare, Android-utvecklare). */
const techInTitle = (names: string) => new RegExp(String.raw`\b(${names})(utvecklare)?\b`);

export const rules: Rule[] = [
  // --- Stack principale (règles d'entrée) ---
  { label: 'TypeScript', tag: 'TypeScript', pattern: /\btypescript\b/, weight: 4, scope: 'any', role: 'entry' },
  { label: 'React', tag: 'React', pattern: /\breact(\.?js)?\b/, weight: 4, scope: 'any', role: 'entry' },
  { label: 'Node.js', tag: 'Node.js', pattern: /\bnode(\.?js)?\b/, weight: 4, scope: 'any', role: 'entry' },
  { label: 'Next.js', tag: 'Next.js', pattern: /\bnext\.?js\b/, weight: 2, scope: 'any', role: 'entry' },
  { label: 'JavaScript', tag: 'JavaScript', pattern: /\bjavascript\b/, weight: 2, scope: 'any', role: 'entry' },
  { label: 'NestJS / Express', tag: 'NestJS / Express', pattern: /\b(nest\.?js|express(\.js)?)\b/, weight: 1, scope: 'any' },

  // --- Intitulé de développeur (règles d'entrée) ---
  { label: 'Full-stack', pattern: /full[\s-]?stack/, weight: 4, scope: 'title', role: 'entry' },
  { label: 'Front / back', pattern: /(front|back)[\s-]?end/, weight: 3, scope: 'title', role: 'entry' },
  {
    label: 'Développeur',
    // « utvecklare » est reconnu à l'intérieur d'un mot, sauf dans les métiers non techniques
    // (affärsutvecklare = business developer, verksamhetsutvecklare…).
    pattern: /\b(developpeur|developpeuse|developers?|software engineer|ingenieur logiciel|programmerare)\b|(?<!affars|verksamhets|organisations|kompetens)utvecklare/,
    weight: 2,
    scope: 'title',
    role: 'entry',
  },
  {
    // « Engineer » seul n'est pas un intitulé de développeur ; avec un signal junior explicite dans
    // l'intitulé, l'offre devient éligible (« AI-Native CI/CD Engineer | Early Career Program »).
    label: 'Ingénieur junior (intitulé)',
    pattern: /^(?=.*(engineer|ingenjor))(?=.*\b(junior|entry[\s-]level|early[\s-]career|graduate|trainee|nyexaminerad)\b)/,
    weight: 0,
    scope: 'title',
    role: 'entry',
  },
  { label: 'Web', pattern: /\bweb\b/, weight: 1, scope: 'title' },

  // --- Niveau ---
  {
    label: 'Junior / débutant accepté',
    tag: 'junior',
    pattern: /\b(junior|debutant|jeune diplome|premier emploi|first job|entry[\s-]level|early[\s-]career|graduate|new grad|nyexaminerad|nyexad|trainee)\b/,
    weight: 4,
    scope: 'any',
    role: 'junior',
  },
  {
    label: 'Senior',
    pattern: /\b(seniora?|confirme|experimente|expert|lead|principal|staff|architecte|architect)\b|arkitekt/,
    weight: -6,
    scope: 'title',
    role: 'senior-title',
  },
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
  // Formulations explicites seulement : « engelska » seul figure dans presque toute annonce suédoise.
  { label: 'Anglais comme langue de travail', pattern: /\b(english[\s-]speaking|working language is english|fluent in english)\b/, weight: 1, scope: 'any' },
  {
    label: 'Suédois courant demandé',
    pattern: /\b(flytande (i )?svenska|svenska i tal och skrift|goda kunskaper i svenska|fluent (in )?swedish|swedish is (required|a must)|obehindrat (i )?svenska)\b/,
    weight: -4,
    scope: 'any',
  },

  // --- Technos non maîtrisées : pénalisées, jamais exclues ---
  { label: 'Poste centré Django / Python', pattern: techInTitle('django|python'), weight: -5, scope: 'title', role: 'other-tech-title' },
  { label: 'Poste centré Swift / iOS', pattern: techInTitle('swift|ios'), weight: -5, scope: 'title', role: 'other-tech-title' },
  {
    // « sql » en mot entier couvre aussi PL/SQL et T-SQL, mais pas MySQL ni PostgreSQL.
    label: 'Poste centré autre techno',
    pattern: new RegExp(
      `${techInTitle('java|php|symfony|laravel|dotnet|cobol|sap|salesforce|android|kotlin|ruby|golang|rust|sql|embarque|embedded|data engineer|data scientist|devops|sre|qa|testeur|testare').source}|\\.net\\b|\\bc(#|\\+\\+)`,
    ),
    weight: -5,
    scope: 'title',
    role: 'other-tech-title',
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

/**
 * Seuils des trois blocs du mail. En dessous de `limite`, l'offre n'est pas envoyée.
 * Une offre plafonnée (intitulé senior ou autre techno) ne dépasse jamais `aRegarder - 1`.
 */
export const thresholds = {
  top: 10,
  aRegarder: 5,
  limite: 1,
};
