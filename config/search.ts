/** Paramètres de collecte : ce qu'on demande aux API. Le tri fin se fait dans config/scoring.ts. */

export const searchConfig = {
  /** 3 jours : couvre un week-end ou une exécution ratée. Mettre 31 pour le tout premier envoi. */
  lookbackDays: 3,

  franceTravail: {
    /**
     * Interrupteur. L'API « Offres d'emploi » n'est plus en libre-service : tant que France Travail
     * n'a pas accordé le scope `api_offresdemploiv2`, laisser `false`. Désactivée, la source
     * n'émet aucun appel et apparaît « en attente d'accès » dans le résumé.
     */
    enabled: false,
    /**
     * Engagement : moins de 20 appels par jour. 9 par exécution (jeton compris) laisse la place
     * à l'exécution planifiée plus un lancement manuel le même jour (18 appels).
     */
    maxCallsPerRun: 9,
    departement: '33',
    /**
     * Une requête par entrée, fusionnées ensuite. M1805 = Études et développement informatique,
     * M1855 = Développeur web (ROME 4.0). Si l'API refuse un code, seule cette requête échoue.
     */
    queries: [
      { codeROME: 'M1805' },
      { codeROME: 'M1855' },
      { motsCles: 'développeur' },
    ] as Array<Record<string, string>>,
    /** 'CDI' pour ne demander que les CDI, null pour tout récupérer. */
    typeContrat: 'CDI' as string | null,
  },

  jobtech: {
    /** 01 = Stockholms län (Stockholm, Solna, Sundbyberg, Kista…). */
    regions: ['01'],
    /** apaJ_2ja_LuF = domaine Data/IT de la taxonomie JobTech. */
    occupationFields: ['apaJ_2ja_LuF'],
  },

  /** JobAd Links : mêmes filtres que JobSearch, mais les régions sont des identifiants de taxonomie. */
  jobtechLinks: {
    /** CifL_Rzy_Mku = Stockholms län. */
    regions: ['CifL_Rzy_Mku'],
    /** apaJ_2ja_LuF = Data/IT. Ici le domaine est attribué automatiquement par JobTech, pas par l'employeur. */
    occupationFields: ['apaJ_2ja_LuF'],
    /**
     * Source écartée côté serveur (libellé de `source_links`). Les annonces Platsbanken sont déjà
     * fournies par JobSearch, avec leur description complète. null pour tout demander.
     */
    excludeSource: 'arbetsformedlingen.se' as string | null,
  },

  /** API publiques des ATS. La liste des entreprises est dans config/companies.ts. */
  ats: {
    /**
     * Lieux retenus, comparés au lieu de chaque offre après normalisation (minuscules, sans accents),
     * en mots entiers. Pas de « Bruges » : la ville belge donnerait des faux positifs.
     */
    zones: {
      bordeaux: [
        'bordeaux', 'gironde', 'merignac', 'pessac', 'talence', 'begles', 'cenon', 'lormont', 'floirac',
        'le bouscat', 'blanquefort', 'gradignan', "villenave-d'ornon", 'le haillan', 'eysines',
        'saint-medard-en-jalles', 'martillac', 'canejan', 'cestas', 'libourne',
      ],
      stockholm: [
        'stockholm', 'solna', 'sundbyberg', 'kista', 'nacka', 'lidingo', 'danderyd', 'taby', 'sollentuna',
        'jarfalla', 'huddinge', 'botkyrka', 'sodertalje', 'upplands vasby', 'bromma',
      ],
    },
    /** Entreprises interrogées en parallèle. Les appels vers une même entreprise restent séquentiels. */
    concurrency: 4,
    /** SmartRecruiters : pages de 100 offres au plus par entreprise et par pays. */
    smartRecruitersMaxPages: 15,
  },
};
