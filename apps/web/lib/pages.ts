/** Informational pages. Legal texts are DRAFTS pending review by qualified counsel (charter §37). */
export interface InfoPage { title: string; description: string; draft?: boolean; sections: [heading: string, body: string][] }

export const PAGES: Record<string, InfoPage> = {
  about: { title: 'About us', description: 'Who we are and what we stand for.', sections: [
    ['What we are building', 'A home for original, fast, fair browser games that anyone can play instantly on a phone, tablet or computer, with no downloads and no mandatory sign-up.'],
    ['What we promise', 'No real-money gaming, betting or cash prizes. No fake ratings or player counts. Leaderboards you can trust: scores from our verified games are re-simulated on our servers before they count. Rewards are for fun and have no cash value.'],
    ['Original games', 'Our studio makes its own games. Every game lists who made it, how scores are checked and what devices and controls it supports.'],
  ] },
  help: { title: 'Help & FAQ', description: 'Answers to common questions.', sections: [
    ['Do I need an account?', 'No. Press Play and you are playing. We keep your progress as a guest on this device. Create an account to keep it across devices; your guest progress comes with you.'],
    ['Why was my score “not counted”?', 'Some games let us replay your moves on our server. If the replay does not match the reported score, or the run finished faster than the game allows, the score is kept in your history but not ranked. This is an automatic check, not an accusation. If you think it is wrong, open your profile, find it under “Scores that did not count” and choose “Ask for a review”. A person will look at it.'],
    ['What is a daily challenge?', 'Everyone gets the same puzzle each day (UTC). Your first run counts for the daily leaderboard. After that you can keep practising. You can replay past days as practice from the Daily page.'],
    ['What is practice mode?', 'Practice runs never affect leaderboards, so you can learn a game without pressure.'],
    ['Why is a hinted run unranked?', 'Hints help you learn. To keep rankings fair, runs that used hints are marked as assisted and do not rank.'],
    ['A game will not load', 'Try “Try again” on the player. Turning on Lite Mode in settings (⚙️) can help on slow connections. If it keeps failing, report it from the game page and we will look into it.'],
    ['How do I contact support?', 'Open the Support page (linked at the bottom of every page). Choose what it is about and describe it. For a bug we ask for the steps and what happened, and your browser and screen size are added for you. You can follow the replies on the same page, and you will get a notification when we answer.'],
  ] },
  accessibility: { title: 'Accessibility', description: 'Our accessibility commitment and current status.', sections: [
    ['Our target', 'We aim for WCAG 2.2 AA across the website. Games are assessed separately and each game page lists verified accessibility features such as keyboard-only play, one-handed play, reduced motion and no time pressure.'],
    ['Settings', 'Use the ⚙️ menu to switch theme, turn on Lite Mode, reduce motion, increase text size, or start games muted. Your choices are saved on this device.'],
    ['What we test', 'On every change, automated checks run the axe accessibility rules for WCAG 2.2 A and AA on 15 key pages in the Chromium, Firefox and WebKit (Safari) browser engines. Pair Bloom and Sprint Sums are tested end to end using the keyboard only. These automated checks catch many problems but not all of them.'],
    ['Known limitations', 'We have not yet completed an independent accessibility audit. Some canvas-based games (Glowworm, Prism Breaker) are not usable with a screen reader; Pair Bloom and Sprint Sums are designed to be. Please tell us about barriers using the game report button or the contact details below.'],
  ] },
  parents: { title: 'For parents and guardians', description: 'How we keep play safe for younger players.', sections: [
    ['Safe by default', 'Guests are anonymous. There is no chat or direct messaging. Forums and reviews are public, need an account and are moderated: posts from players under 16 are checked by a moderator before anyone else sees them, posts with links or contact details are held for everyone, and any post can be reported. We do not show advertising at this stage. Our games contain no gambling mechanics, loot boxes or paid randomized rewards.'],
    ['Time and wellbeing', 'We avoid pressure tactics such as punishing streaks. Daily challenges are optional and missing a day costs nothing.'],
    ['Coming next', 'Family profiles with time settings and age-appropriate discovery are on our roadmap. This guidance will be reviewed by child-safety specialists before launch.'],
  ] },
  guidelines: { title: 'Community guidelines and code of conduct', description: 'How we expect everyone to behave, and what happens if they don’t.', draft: true, sections: [
    ['Who this is for', 'Everyone who plays, makes an account, contacts support or takes part in any Joyloop community space, including staff. These rules apply anywhere you represent yourself as part of Joyloop.'],
    ['Play fair', 'Do not use cheats, bots, automation, modified games or other people’s accounts to post scores. Do not look for ways to break scoring and keep them to yourself: report them on the Security page instead. Automated checks may exclude results that cannot be confirmed; that is not an accusation, and you can ask for a review.'],
    ['Be kind', 'Usernames and display names must not be hateful, sexual, threatening, or impersonate another person or Joyloop staff. No harassment, bullying, or discrimination based on who someone is.'],
    ['Keep it safe', 'Never share your own or anyone else’s personal details (address, phone number, school, passwords). Joyloop has no private chat with strangers by design; forum posts and reviews are public and moderated. If you ever feel unsafe, contact support with the “Privacy or my data” category and we will treat it as a priority.'],
    ['No spam or selling', 'Do not advertise, sell accounts or offer to trade anything for money. Joyloop has no real-money features, and XP and achievements have no cash value.'],
    ['Forums, reviews and ideas', 'Stay on topic and be specific. No links, contact details or social media handles: posts that contain them wait for a moderator. Posts from players under 16 always wait for a moderator. Three reports, or one child-safety report, hide a post until a moderator decides. Vote once per account; do not organise vote brigades.'],
    ['Community spaces', 'Official community links (for example a Discord server) will be listed here when they open. The same rules will apply there, and their moderators will enforce them.'],
    ['What happens if rules are broken', 'Depending on what happened: a score may be removed, a name changed, or an account suspended for a set time or, for serious or repeated harm, with no end date. Suspended players see the reason when they sign in. Every staff action is recorded with its reason.'],
    ['Appeals', 'If you think we got it wrong, ask for a review of a score from your profile, or contact support about anything else.'],
    ['Report problems', 'Use “Report a problem” on any game page, or the Support page. Every report is reviewed by a person.'],
  ] },
  privacy: { title: 'Privacy notice', description: 'What data we collect and why.', draft: true, sections: [
    ['Draft notice', 'This is a working draft for the development preview and is awaiting review by the site owner and will be finalized before public launch (GDPR, India DPDP and COPPA considerations are tracked in our compliance register).'],
    ['What we collect', 'Guests: an anonymous identifier, games played, scores, achievements and favourites. Accounts: additionally your email, username and a securely hashed password. We do not collect your name, birthday, location or contacts.'],
    ['Why', 'To run games, keep your progress, show fair leaderboards and keep the service secure. We do not sell personal data and do not run behavioural advertising.'],
    ['Support requests', 'If you contact support, we keep your messages and, for bug reports, the browser, system and screen size your device reported, so we can help. They are included in your data download and deleted with your account.'],
    ['Your controls', 'Download your data, reset guest progress, sign out everywhere, or delete your account from your profile’s Privacy tab.'],
    ['Cookies', 'We use one essential, httpOnly session cookie to keep you signed in (or to keep your guest progress). Display preferences are stored in your browser’s local storage. Optional usage analytics are off unless you turn them on in Privacy choices; they use no cookies, and switching them off erases what was collected. No advertising cookies are set.'],
  ] },
  terms: { title: 'Terms of use', description: 'The rules for using the service.', draft: true, sections: [
    ['Draft terms', 'These draft terms apply to the development preview and will be replaced by reviewed terms before launch.'],
    ['Free to play', 'The service is free. Virtual points, XP and achievements have no monetary value and cannot be exchanged, transferred or withdrawn.'],
    ['Fair play', 'You agree not to interfere with games, scores or other players. We may exclude scores or suspend accounts that break the rules, with a route to appeal.'],
  ] },
  cookies: { title: 'Cookies', description: 'Which cookies we use.', draft: true, sections: [
    ['Essential only', 'h5_session: keeps your guest or account session. httpOnly, same-site, expires after 30 days (accounts) or 180 days (guests). No consent banner is needed for essential cookies; Optional analytics, if you turn them on in Privacy choices, use no cookies. A consent banner will be added before any optional cookie is introduced.'],
  ] },
  copyright: { title: 'Copyright & reporting', description: 'Report content or rights concerns.', sections: [
    ['Our content', 'All games currently listed are original works of our studio, with code and procedurally drawn art written in-house. Provenance is recorded in our licence register.'],
    ['Report a concern', 'Use “Report a problem” → “Copyright concern” on the game page. We review every report and can remove a game quickly while we investigate.'],
  ] },
  developers: { title: 'For developers', description: 'Publish your HTML5 game with us.', sections: [
    ['Status', 'The developer portal is in development. Our game SDK and protocol (lifecycle events, scores, saves, capabilities) already power our own games.'],
    ['What we will offer', 'A sandbox and SDK inspector to test integration, transparent quality reviews with actionable feedback, fair score verification options, analytics, and a clear revenue-share model once monetization is approved.'],
    ['Interested?', 'Developer onboarding opens in a later phase. Check the public roadmap for progress.'],
  ] },
  roadmap: { title: 'Public roadmap', description: 'What we are working on.', sections: [
    ['Now', 'Original games, instant guest play, fair verified leaderboards, daily challenges and Daily Passport, Smart Play filters by time, mood, device and accessibility, Lite Mode.'],
    ['Next', 'Challenge links (beat my score), notifications, recommendations, more originals, cloud saves in games, collections and playlists.'],
    ['Later', 'Friends and private rooms, multiplayer, free tournaments, the developer portal and SDK, partner distribution, more languages.'],
  ] },
  status: { title: 'Service status', description: 'Current service health.', sections: [
    ['Live status', 'A public status page with uptime history will be connected to our monitoring before launch. For now, if games will not load, try again shortly or report the problem from the game page.'],
  ] },
};
