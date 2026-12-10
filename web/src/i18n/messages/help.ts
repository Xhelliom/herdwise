import { defineMessages } from "../define";

// The « Aide » agent (ADR 0066): a conversation that answers usage questions from the guide.
export const help = defineMessages({
  "aide.menu": { en: "Help", fr: "Aide" },
  "aide.more": { en: "More actions", fr: "Plus d'actions" },
  "aide.title": { en: "Help", fr: "Aide" },
  "aide.intro": {
    en: "A light agent that has read the usage guide answers your questions about the app, and tells you where to tap. It changes nothing. It stops by itself after 30 min of silence.",
    fr: "Un agent léger qui a lu le guide d'usage répond à tes questions sur l'app et te dit où taper. Il ne change rien. Il s'arrête seul après 30 min sans échange.",
  },
  "aide.start": { en: "Ask for help", fr: "Poser une question" },
  "aide.starting": { en: "Starting…", fr: "Démarrage…" },
  "aide.warmingUp": { en: "Reading the guide…", fr: "Il lit le guide…" },
  "aide.placeholder": { en: "Ask how to do something…", fr: "Demande comment faire…" },
  "aide.message": { en: "Your question", fr: "Ta question" },
  "aide.send": { en: "Send", fr: "Envoyer" },
  "aide.thread": { en: "Help conversation", fr: "Conversation d'aide" },
  "aide.settings": { en: "Stuck? Ask the help agent", fr: "Un doute ? Demande à l'agent d'aide" },
  "aide.welcome": { en: "Welcome to Herdwise! Three first steps:", fr: "Bienvenue dans Herdwise ! Trois premiers pas :" },
  "aide.steps": { en: "First steps", fr: "Premiers pas" },
  "aide.step.project": { en: "Add a project", fr: "Ajouter un projet" },
  "aide.step.project.why": { en: "Your agents work on one of your git repos.", fr: "Tes agents travaillent sur un de tes dépôts git." },
  "aide.step.phone": { en: "Enable notifications", fr: "Activer les notifications" },
  "aide.step.phone.do": { en: "Enable", fr: "Activer" },
  "aide.step.phone.why": { en: "Your phone rings when an agent waits for you.", fr: "Le téléphone sonne quand un agent t'attend." },
  "aide.step.orchestrator": { en: "Start the orchestrator", fr: "Démarrer l'orchestrateur" },
  "aide.step.orchestrator.do": { en: "Start", fr: "Démarrer" },
  "aide.step.orchestrator.why": { en: "It runs a project's cards for you (needs a project).", fr: "Il mène les cartes d'un projet pour toi (après le projet)." },
  "aide.step.done": { en: "Done", fr: "Fait" },
  "aide.hint": { en: "Find help again here: « ⋯ » › Help.", fr: "L'aide se rouvre ici : « ⋯ » › Aide." },
  "aide.err.missing": {
    en: "The help agent needs Claude Code signed in on this machine: it is not installed. Install it (claude.ai/install.sh), run \"claude\" once to sign in, then try again.",
    fr: "L'agent d'aide a besoin de Claude Code connecté sur cette machine : il n'est pas installé. Installe-le (claude.ai/install.sh), lance « claude » une fois pour te connecter, puis réessaie.",
  },
  "aide.err.login": {
    en: "The help agent needs Claude Code signed in on this machine: you are not signed in. Run \"claude\" in a terminal, sign in, then try again.",
    fr: "L'agent d'aide a besoin de Claude Code connecté sur cette machine : tu n'es pas connecté. Lance « claude » dans un terminal, connecte-toi, puis réessaie.",
  },
  "aide.err.other": {
    en: "The help agent did not start. It needs Claude Code signed in on this machine: check with \"claude\" in a terminal. ({reason})",
    fr: "L'agent d'aide n'a pas démarré. Il lui faut Claude Code connecté sur cette machine : vérifie avec « claude » dans un terminal. ({reason})",
  },
  "aide.card.hint": { en: "A project, notifications, the orchestrator.", fr: "Un projet, les notifications, l'orchestrateur." },
  "aide.card.open": { en: "See the steps", fr: "Voir les étapes" },
  "aide.card.hide": { en: "Hide", fr: "Masquer" },
});
