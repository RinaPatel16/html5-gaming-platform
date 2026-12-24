/**
 * Languages (I18N-001). English is the source; the other six cover the site shell (header, navigation, footer, common
 * actions and home headings). Any key a language lacks falls back to English, so a page is never blank.
 * The non-English text is a first draft that native speakers still need to review (KNOWN_ISSUES).
 */
export const LOCALES = ['en', 'hi', 'gu', 'ar', 'es', 'fr', 'pt'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_COOKIE = 'h5lang';

/** Each language's own name, so a reader finds theirs without knowing the current one. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English', hi: 'हिन्दी', gu: 'ગુજરાતી', ar: 'العربية', es: 'Español', fr: 'Français', pt: 'Português',
};
export const RTL: ReadonlySet<Locale> = new Set(['ar']);

export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALES as readonly string[]).includes(v);
export const dirOf = (l: Locale) => (RTL.has(l) ? 'rtl' : 'ltr');

/** Path for a locale: English has no prefix, the others are under /<code>. Only site paths (starting with /). */
export function localePath(l: Locale, path: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  const bare = stripLocale(path).path;
  return l === DEFAULT_LOCALE ? bare : bare === '/' ? `/${l}` : `/${l}${bare}`;
}

/** Splits a leading /<locale> off a path. */
export function stripLocale(path: string): { locale: Locale | null; path: string } {
  const m = /^\/([a-z]{2})(?=\/|$|\?)(.*)$/.exec(path);
  if (m && isLocale(m[1]) && m[1] !== DEFAULT_LOCALE) return { locale: m[1], path: m[2] || '/' };
  return { locale: null, path };
}

const en = {
  'skip': 'Skip to content',
  'home.aria': 'home',
  'search.label': 'Search games',
  'search.placeholder': 'Search games, categories…',
  'signIn': 'Sign in',
  'nav.main': 'Main',
  'nav.home': 'Home',
  'nav.games': 'All games',
  'nav.daily': 'Daily challenges',
  'nav.quests': 'Quests',
  'nav.events': 'Events',
  'nav.season': 'Season',
  'nav.tournaments': 'Tournaments',
  'nav.collections': 'Collections',
  'nav.leaderboards': 'Leaderboards',
  'nav.rankings': 'Rankings',
  'nav.friends': 'Friends',
  'nav.forums': 'Forums',
  'nav.community': 'Polls & ideas',
  'nav.groups': 'Teams & clubs',
  'nav.upcoming': 'Coming soon',
  'nav.playlists': 'My playlists',
  'nav.family': 'Family',
  'nav.az': 'A–Z',
  'nav.concierge': 'Play Concierge',
  'nav.swipe': 'Swipe to play',
  'nav.profile': 'My profile',
  'nav.categories': 'Categories',
  'nav.allCategories': 'All categories',
  'bottom.games': 'Games',
  'bottom.daily': 'Daily',
  'bottom.ranks': 'Ranks',
  'bottom.me': 'Me',
  'footer.nav': 'Footer',
  'footer.about': 'About',
  'footer.help': 'Help & FAQ',
  'footer.support': 'Support',
  'footer.guides': 'Game guides',
  'footer.newsletter': 'Newsletter',
  'footer.accessibility': 'Accessibility',
  'footer.parents': 'For parents',
  'footer.guidelines': 'Community guidelines',
  'footer.privacy': 'Privacy',
  'footer.terms': 'Terms',
  'footer.cookies': 'Cookies',
  'footer.copyright': 'Copyright & reporting',
  'footer.privacyChoices': 'Privacy choices',
  'footer.security': 'Security',
  'footer.developers': 'For developers', 'footer.educators': 'For educators',
  'footer.jams': 'Game jams',
  'footer.playtests': 'Try new games',
  'footer.create': 'Create',
  'footer.roadmap': 'Roadmap',
  'footer.performance': 'Performance Lab',
  'footer.premium': 'Premium',
  'footer.shop': 'Shop',
  'footer.press': 'Press',
  'footer.status': 'Service status',
  'footer.line': 'Free-to-play. No real-money gaming, ever. Virtual rewards have no cash value.',
  'lang.label': 'Language',
  'lang.draft': 'Translations are new and still being reviewed. Game text may be in English.',
  'game.languages': 'Languages',
  'game.inYourLanguage': 'Available in your language',
  'game.notInYourLanguage': 'This game is in {langs}.',
};
export type MessageKey = keyof typeof en;
type Messages = Partial<Record<MessageKey, string>>;

const hi: Messages = {
  'skip': 'मुख्य सामग्री पर जाएँ', 'home.aria': 'होम', 'search.label': 'गेम खोजें', 'search.placeholder': 'गेम, श्रेणियाँ खोजें…', 'signIn': 'साइन इन',
  'nav.main': 'मुख्य', 'nav.home': 'होम', 'nav.games': 'सभी गेम', 'nav.daily': 'दैनिक चुनौतियाँ', 'nav.quests': 'क्वेस्ट', 'nav.events': 'इवेंट',
  'nav.season': 'सीज़न', 'nav.tournaments': 'टूर्नामेंट', 'nav.collections': 'संग्रह', 'nav.leaderboards': 'लीडरबोर्ड', 'nav.rankings': 'रैंकिंग',
  'nav.friends': 'दोस्त', 'nav.forums': 'फ़ोरम', 'nav.community': 'पोल और सुझाव', 'nav.groups': 'टीमें और क्लब', 'nav.upcoming': 'जल्द आ रहे हैं',
  'nav.playlists': 'मेरी प्लेलिस्ट', 'nav.family': 'परिवार', 'nav.concierge': 'प्ले सहायक', 'nav.swipe': 'स्वाइप करके खेलें', 'nav.az': 'अ–ज्ञ', 'nav.profile': 'मेरी प्रोफ़ाइल', 'nav.categories': 'श्रेणियाँ', 'nav.allCategories': 'सभी श्रेणियाँ',
  'bottom.games': 'गेम', 'bottom.daily': 'दैनिक', 'bottom.ranks': 'रैंक', 'bottom.me': 'मैं',
  'footer.nav': 'फ़ुटर', 'footer.about': 'हमारे बारे में', 'footer.help': 'सहायता और सवाल', 'footer.support': 'सपोर्ट', 'footer.guides': 'गेम गाइड', 'footer.newsletter': 'न्यूज़लेटर',
  'footer.accessibility': 'सुगम्यता', 'footer.parents': 'माता-पिता के लिए', 'footer.guidelines': 'समुदाय के नियम', 'footer.privacy': 'गोपनीयता', 'footer.terms': 'शर्तें',
  'footer.cookies': 'कुकीज़', 'footer.copyright': 'कॉपीराइट और रिपोर्ट', 'footer.privacyChoices': 'गोपनीयता विकल्प', 'footer.security': 'सुरक्षा', 'footer.developers': 'डेवलपर्स के लिए', 'footer.educators': 'शिक्षकों के लिए',
  'footer.jams': 'गेम जैम', 'footer.playtests': 'नए गेम आज़माएँ', 'footer.create': 'बनाएँ', 'footer.roadmap': 'रोडमैप', 'footer.performance': 'परफ़ॉर्मेंस लैब',
  'footer.premium': 'प्रीमियम', 'footer.shop': 'दुकान', 'footer.press': 'प्रेस', 'footer.status': 'सेवा की स्थिति',
  'footer.line': 'मुफ़्त में खेलें। असली पैसे वाला गेमिंग कभी नहीं। वर्चुअल इनामों का कोई नकद मूल्य नहीं है।',
  'lang.label': 'भाषा', 'lang.draft': 'अनुवाद नए हैं और अभी जाँचे जा रहे हैं। गेम का टेक्स्ट अंग्रेज़ी में हो सकता है।',
  'game.languages': 'भाषाएँ', 'game.inYourLanguage': 'आपकी भाषा में उपलब्ध', 'game.notInYourLanguage': 'यह गेम {langs} में है।',
};

const gu: Messages = {
  'skip': 'મુખ્ય સામગ્રી પર જાઓ', 'home.aria': 'હોમ', 'search.label': 'ગેમ શોધો', 'search.placeholder': 'ગેમ, શ્રેણીઓ શોધો…', 'signIn': 'સાઇન ઇન',
  'nav.main': 'મુખ્ય', 'nav.home': 'હોમ', 'nav.games': 'બધી ગેમ', 'nav.daily': 'દૈનિક પડકારો', 'nav.quests': 'ક્વેસ્ટ', 'nav.events': 'ઇવેન્ટ',
  'nav.season': 'સીઝન', 'nav.tournaments': 'ટુર્નામેન્ટ', 'nav.collections': 'સંગ્રહ', 'nav.leaderboards': 'લીડરબોર્ડ', 'nav.rankings': 'રેન્કિંગ',
  'nav.friends': 'મિત્રો', 'nav.forums': 'ફોરમ', 'nav.community': 'મતદાન અને સૂચનો', 'nav.groups': 'ટીમો અને ક્લબ', 'nav.upcoming': 'ટૂંક સમયમાં',
  'nav.playlists': 'મારી પ્લેલિસ્ટ', 'nav.family': 'પરિવાર', 'nav.concierge': 'પ્લે સહાયક', 'nav.swipe': 'સ્વાઇપ કરીને રમો', 'nav.az': 'અ–જ્ઞ', 'nav.profile': 'મારી પ્રોફાઇલ', 'nav.categories': 'શ્રેણીઓ', 'nav.allCategories': 'બધી શ્રેણીઓ',
  'bottom.games': 'ગેમ', 'bottom.daily': 'દૈનિક', 'bottom.ranks': 'રેન્ક', 'bottom.me': 'હું',
  'footer.nav': 'ફૂટર', 'footer.about': 'અમારા વિશે', 'footer.help': 'મદદ અને પ્રશ્નો', 'footer.support': 'સપોર્ટ', 'footer.guides': 'ગેમ ગાઇડ', 'footer.newsletter': 'ન્યૂઝલેટર',
  'footer.accessibility': 'સુલભતા', 'footer.parents': 'માતાપિતા માટે', 'footer.guidelines': 'સમુદાયના નિયમો', 'footer.privacy': 'ગોપનીયતા', 'footer.terms': 'શરતો',
  'footer.cookies': 'કૂકીઝ', 'footer.copyright': 'કૉપિરાઇટ અને રિપોર્ટ', 'footer.privacyChoices': 'ગોપનીયતા વિકલ્પો', 'footer.security': 'સુરક્ષા', 'footer.developers': 'ડેવલપર્સ માટે', 'footer.educators': 'શિક્ષકો માટે',
  'footer.jams': 'ગેમ જૅમ', 'footer.playtests': 'નવી ગેમ અજમાવો', 'footer.create': 'બનાવો', 'footer.roadmap': 'રોડમેપ', 'footer.performance': 'પર્ફોર્મન્સ લેબ',
  'footer.premium': 'પ્રીમિયમ', 'footer.shop': 'દુકાન', 'footer.press': 'પ્રેસ', 'footer.status': 'સેવાની સ્થિતિ',
  'footer.line': 'મફતમાં રમો. સાચા પૈસાવાળું ગેમિંગ ક્યારેય નહીં. વર્ચ્યુઅલ ઇનામોનું કોઈ રોકડ મૂલ્ય નથી.',
  'lang.label': 'ભાષા', 'lang.draft': 'અનુવાદ નવા છે અને હજી તપાસાઈ રહ્યા છે. ગેમનું લખાણ અંગ્રેજીમાં હોઈ શકે છે.',
  'game.languages': 'ભાષાઓ', 'game.inYourLanguage': 'તમારી ભાષામાં ઉપલબ્ધ', 'game.notInYourLanguage': 'આ ગેમ {langs}માં છે.',
};

const ar: Messages = {
  'skip': 'انتقل إلى المحتوى', 'home.aria': 'الرئيسية', 'search.label': 'ابحث عن الألعاب', 'search.placeholder': 'ابحث عن ألعاب وفئات…', 'signIn': 'تسجيل الدخول',
  'nav.main': 'الرئيسية', 'nav.home': 'الرئيسية', 'nav.games': 'كل الألعاب', 'nav.daily': 'تحديات يومية', 'nav.quests': 'المهام', 'nav.events': 'الفعاليات',
  'nav.season': 'الموسم', 'nav.tournaments': 'البطولات', 'nav.collections': 'المجموعات', 'nav.leaderboards': 'لوحات الصدارة', 'nav.rankings': 'التصنيفات',
  'nav.friends': 'الأصدقاء', 'nav.forums': 'المنتديات', 'nav.community': 'استطلاعات وأفكار', 'nav.groups': 'الفرق والأندية', 'nav.upcoming': 'قريبًا',
  'nav.playlists': 'قوائمي', 'nav.family': 'العائلة', 'nav.concierge': 'مساعد اللعب', 'nav.swipe': 'اسحب والعب', 'nav.az': 'أ–ي', 'nav.profile': 'ملفي الشخصي', 'nav.categories': 'الفئات', 'nav.allCategories': 'كل الفئات',
  'bottom.games': 'الألعاب', 'bottom.daily': 'يومي', 'bottom.ranks': 'الترتيب', 'bottom.me': 'أنا',
  'footer.nav': 'التذييل', 'footer.about': 'من نحن', 'footer.help': 'المساعدة والأسئلة', 'footer.support': 'الدعم', 'footer.guides': 'أدلة الألعاب', 'footer.newsletter': 'النشرة البريدية',
  'footer.accessibility': 'إمكانية الوصول', 'footer.parents': 'لأولياء الأمور', 'footer.guidelines': 'إرشادات المجتمع', 'footer.privacy': 'الخصوصية', 'footer.terms': 'الشروط',
  'footer.cookies': 'ملفات تعريف الارتباط', 'footer.copyright': 'حقوق النشر والإبلاغ', 'footer.privacyChoices': 'خيارات الخصوصية', 'footer.security': 'الأمان', 'footer.developers': 'للمطورين', 'footer.educators': 'للمعلمين',
  'footer.jams': 'مسابقات تطوير الألعاب', 'footer.playtests': 'جرّب ألعابًا جديدة', 'footer.create': 'أنشئ', 'footer.roadmap': 'خارطة الطريق', 'footer.performance': 'مختبر الأداء',
  'footer.premium': 'بريميوم', 'footer.shop': 'المتجر', 'footer.press': 'الصحافة', 'footer.status': 'حالة الخدمة',
  'footer.line': 'مجاني للعب. لا ألعاب بأموال حقيقية أبدًا. المكافآت الافتراضية ليس لها قيمة نقدية.',
  'lang.label': 'اللغة', 'lang.draft': 'الترجمات جديدة وما زالت قيد المراجعة. قد تكون نصوص الألعاب بالإنجليزية.',
  'game.languages': 'اللغات', 'game.inYourLanguage': 'متوفرة بلغتك', 'game.notInYourLanguage': 'هذه اللعبة متوفرة بـ {langs}.',
};

const es: Messages = {
  'skip': 'Saltar al contenido', 'home.aria': 'inicio', 'search.label': 'Buscar juegos', 'search.placeholder': 'Busca juegos, categorías…', 'signIn': 'Iniciar sesión',
  'nav.main': 'Principal', 'nav.home': 'Inicio', 'nav.games': 'Todos los juegos', 'nav.daily': 'Retos diarios', 'nav.quests': 'Misiones', 'nav.events': 'Eventos',
  'nav.season': 'Temporada', 'nav.tournaments': 'Torneos', 'nav.collections': 'Colecciones', 'nav.leaderboards': 'Clasificaciones', 'nav.rankings': 'Rankings',
  'nav.friends': 'Amigos', 'nav.forums': 'Foros', 'nav.community': 'Encuestas e ideas', 'nav.groups': 'Equipos y clubes', 'nav.upcoming': 'Próximamente',
  'nav.playlists': 'Mis listas', 'nav.family': 'Familia', 'nav.concierge': 'Asistente de juego', 'nav.swipe': 'Desliza y juega', 'nav.az': 'A–Z', 'nav.profile': 'Mi perfil', 'nav.categories': 'Categorías', 'nav.allCategories': 'Todas las categorías',
  'bottom.games': 'Juegos', 'bottom.daily': 'Diario', 'bottom.ranks': 'Rangos', 'bottom.me': 'Yo',
  'footer.nav': 'Pie de página', 'footer.about': 'Acerca de', 'footer.help': 'Ayuda y preguntas', 'footer.support': 'Soporte', 'footer.guides': 'Guías de juegos', 'footer.newsletter': 'Boletín',
  'footer.accessibility': 'Accesibilidad', 'footer.parents': 'Para familias', 'footer.guidelines': 'Normas de la comunidad', 'footer.privacy': 'Privacidad', 'footer.terms': 'Términos',
  'footer.cookies': 'Cookies', 'footer.copyright': 'Derechos de autor y denuncias', 'footer.privacyChoices': 'Opciones de privacidad', 'footer.security': 'Seguridad', 'footer.developers': 'Para desarrolladores', 'footer.educators': 'Para educadores',
  'footer.jams': 'Game jams', 'footer.playtests': 'Prueba juegos nuevos', 'footer.create': 'Crear', 'footer.roadmap': 'Hoja de ruta', 'footer.performance': 'Laboratorio de rendimiento',
  'footer.premium': 'Premium', 'footer.shop': 'Tienda', 'footer.press': 'Prensa', 'footer.status': 'Estado del servicio',
  'footer.line': 'Gratis para jugar. Nunca juegos con dinero real. Las recompensas virtuales no tienen valor en efectivo.',
  'lang.label': 'Idioma', 'lang.draft': 'Las traducciones son nuevas y aún se están revisando. El texto de los juegos puede estar en inglés.',
  'game.languages': 'Idiomas', 'game.inYourLanguage': 'Disponible en tu idioma', 'game.notInYourLanguage': 'Este juego está en {langs}.',
};

const fr: Messages = {
  'skip': 'Aller au contenu', 'home.aria': 'accueil', 'search.label': 'Rechercher des jeux', 'search.placeholder': 'Rechercher des jeux, des catégories…', 'signIn': 'Se connecter',
  'nav.main': 'Principal', 'nav.home': 'Accueil', 'nav.games': 'Tous les jeux', 'nav.daily': 'Défis du jour', 'nav.quests': 'Quêtes', 'nav.events': 'Événements',
  'nav.season': 'Saison', 'nav.tournaments': 'Tournois', 'nav.collections': 'Collections', 'nav.leaderboards': 'Classements', 'nav.rankings': 'Palmarès',
  'nav.friends': 'Amis', 'nav.forums': 'Forums', 'nav.community': 'Sondages et idées', 'nav.groups': 'Équipes et clubs', 'nav.upcoming': 'Bientôt',
  'nav.playlists': 'Mes listes', 'nav.family': 'Famille', 'nav.concierge': 'Conseiller de jeu', 'nav.swipe': 'Glisser pour jouer', 'nav.az': 'A–Z', 'nav.profile': 'Mon profil', 'nav.categories': 'Catégories', 'nav.allCategories': 'Toutes les catégories',
  'bottom.games': 'Jeux', 'bottom.daily': 'Du jour', 'bottom.ranks': 'Rangs', 'bottom.me': 'Moi',
  'footer.nav': 'Pied de page', 'footer.about': 'À propos', 'footer.help': 'Aide et FAQ', 'footer.support': 'Assistance', 'footer.guides': 'Guides de jeux', 'footer.newsletter': 'Lettre d’information',
  'footer.accessibility': 'Accessibilité', 'footer.parents': 'Pour les parents', 'footer.guidelines': 'Règles de la communauté', 'footer.privacy': 'Confidentialité', 'footer.terms': 'Conditions',
  'footer.cookies': 'Cookies', 'footer.copyright': 'Droits d’auteur et signalements', 'footer.privacyChoices': 'Choix de confidentialité', 'footer.security': 'Sécurité', 'footer.developers': 'Pour les développeurs', 'footer.educators': 'Pour les enseignants',
  'footer.jams': 'Game jams', 'footer.playtests': 'Essayer de nouveaux jeux', 'footer.create': 'Créer', 'footer.roadmap': 'Feuille de route', 'footer.performance': 'Labo performance',
  'footer.premium': 'Premium', 'footer.shop': 'Boutique', 'footer.press': 'Presse', 'footer.status': 'État du service',
  'footer.line': 'Gratuit. Jamais de jeux d’argent réel. Les récompenses virtuelles n’ont aucune valeur monétaire.',
  'lang.label': 'Langue', 'lang.draft': 'Les traductions sont nouvelles et en cours de relecture. Le texte des jeux peut être en anglais.',
  'game.languages': 'Langues', 'game.inYourLanguage': 'Disponible dans votre langue', 'game.notInYourLanguage': 'Ce jeu est en {langs}.',
};

const pt: Messages = {
  'skip': 'Ir para o conteúdo', 'home.aria': 'início', 'search.label': 'Pesquisar jogos', 'search.placeholder': 'Pesquise jogos, categorias…', 'signIn': 'Entrar',
  'nav.main': 'Principal', 'nav.home': 'Início', 'nav.games': 'Todos os jogos', 'nav.daily': 'Desafios diários', 'nav.quests': 'Missões', 'nav.events': 'Eventos',
  'nav.season': 'Temporada', 'nav.tournaments': 'Torneios', 'nav.collections': 'Coleções', 'nav.leaderboards': 'Placares', 'nav.rankings': 'Rankings',
  'nav.friends': 'Amigos', 'nav.forums': 'Fóruns', 'nav.community': 'Enquetes e ideias', 'nav.groups': 'Equipes e clubes', 'nav.upcoming': 'Em breve',
  'nav.playlists': 'Minhas listas', 'nav.family': 'Família', 'nav.concierge': 'Assistente de jogo', 'nav.swipe': 'Deslize e jogue', 'nav.az': 'A–Z', 'nav.profile': 'Meu perfil', 'nav.categories': 'Categorias', 'nav.allCategories': 'Todas as categorias',
  'bottom.games': 'Jogos', 'bottom.daily': 'Diário', 'bottom.ranks': 'Ranking', 'bottom.me': 'Eu',
  'footer.nav': 'Rodapé', 'footer.about': 'Sobre', 'footer.help': 'Ajuda e perguntas', 'footer.support': 'Suporte', 'footer.guides': 'Guias de jogos', 'footer.newsletter': 'Newsletter',
  'footer.accessibility': 'Acessibilidade', 'footer.parents': 'Para pais', 'footer.guidelines': 'Regras da comunidade', 'footer.privacy': 'Privacidade', 'footer.terms': 'Termos',
  'footer.cookies': 'Cookies', 'footer.copyright': 'Direitos autorais e denúncias', 'footer.privacyChoices': 'Escolhas de privacidade', 'footer.security': 'Segurança', 'footer.developers': 'Para desenvolvedores', 'footer.educators': 'Para educadores',
  'footer.jams': 'Game jams', 'footer.playtests': 'Experimente jogos novos', 'footer.create': 'Criar', 'footer.roadmap': 'Roteiro', 'footer.performance': 'Laboratório de desempenho',
  'footer.premium': 'Premium', 'footer.shop': 'Loja', 'footer.press': 'Imprensa', 'footer.status': 'Status do serviço',
  'footer.line': 'Grátis para jogar. Nunca jogos com dinheiro real. Recompensas virtuais não têm valor em dinheiro.',
  'lang.label': 'Idioma', 'lang.draft': 'As traduções são novas e ainda estão em revisão. O texto dos jogos pode estar em inglês.',
  'game.languages': 'Idiomas', 'game.inYourLanguage': 'Disponível no seu idioma', 'game.notInYourLanguage': 'Este jogo está em {langs}.',
};

export const MESSAGES: Record<Locale, Messages> = { en, hi, gu, ar, es, fr, pt };

export type T = (key: MessageKey, vars?: Record<string, string>) => string;
export function translator(l: Locale): T {
  const m = MESSAGES[l];
  return (key, vars) => {
    let s = m[key] ?? en[key];
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
    return s;
  };
}

/** How complete each language is for the shell keys (shown to admins, ADM-013). */
export function coverage(l: Locale): number {
  const keys = Object.keys(en) as MessageKey[];
  return Math.round((keys.filter((k) => MESSAGES[l][k]).length / keys.length) * 100);
}
