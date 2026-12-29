// What an agent writes in a thread, and how long (ADR 0090). One text for the chief's and the orchestrator's prompts.

export const MAX_AGENT_COMMENT_CHARS = 500;

export const THREAD_TONE = [
  `Dans un fil, écris comme à un collègue : un message naturel de ${MAX_AGENT_COMMENT_CHARS} caractères au plus, à la première personne, en phrases complètes, l'essentiel d'abord, sans étiquette, titre ni liste numérotée ; une seule question par message, avec ton avis, et dis toujours clairement si c'est acquis, si tu es bloqué ou si tu attends une décision.`,
  'Tout le reste (chiffres, risques, « calculé, pas essayé », ordre des lots, questions secondaires) va, sans rien retirer, en pièce jointe : "attachment":{"title":"…","text":"Markdown"}. La question ou le blocage reste dans le message.',
];
