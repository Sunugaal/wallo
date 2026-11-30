/*
 * Référentiel partagé navigateur + serveur (source unique de vérité).
 * Modifier ici pour adapter les catégories ou numéros d'urgence au pays.
 */
(function (root) {
  const C = {
    TYPES: [
      { id: 'personne_bloquee', label: 'Personnes bloquées', icon: '🆘' },
      { id: 'evacuation', label: "Besoin d'évacuation", icon: '🚣' },
      { id: 'maison_inondee', label: 'Maison inondée', icon: '🏠' },
      { id: 'route_coupee', label: 'Route / pont coupé', icon: '🚧' },
      { id: 'canal_bouche', label: 'Canal / égout bouché', icon: '🕳️' },
      { id: 'autre', label: 'Autre', icon: '❓' },
    ],
    SEVERITIES: [
      { id: 3, label: 'Vie en danger', short: 'Critique', color: '#c62828' },
      { id: 2, label: 'Dangereux', short: 'Élevée', color: '#ef6c00' },
      { id: 1, label: 'Gênant', short: 'Faible', color: '#f9a825' },
    ],
    STATUSES: [
      { id: 'nouveau', label: 'Reçu', color: '#1565c0' },
      { id: 'pris_en_charge', label: 'Pris en charge', color: '#6a1b9a' },
      { id: 'en_cours', label: 'Équipe en route / sur place', color: '#ef6c00' },
      { id: 'resolu', label: 'Résolu', color: '#2e7d32' },
      { id: 'rejete', label: 'Clôturé (doublon / non fondé)', color: '#616161' },
    ],
    // Sénégal par défaut — à adapter.
    EMERGENCY_NUMBERS: [
      { label: 'Sapeurs-pompiers', number: '18' },
      { label: 'Police', number: '17' },
      { label: 'SAMU', number: '1515' },
    ],
    LIMITS: { description: 1000, location_text: 200, phone: 20, people: 10000, photoBytes: 600 * 1024 },
  };
  C.isType = (v) => C.TYPES.some((t) => t.id === v);
  C.isSeverity = (v) => C.SEVERITIES.some((s) => s.id === v);
  C.isStatus = (v) => C.STATUSES.some((s) => s.id === v);
  C.label = (list, id) => (list.find((x) => x.id === id) || { label: id }).label;

  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  else root.WALLO = C;
})(this);
