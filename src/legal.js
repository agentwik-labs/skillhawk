// Terms and privacy, as data for src/prerender.js. Every line describes what the code does today: change it here when
// the code changes (license server: skillhawk-watch/backend; analytics: beaconTag in prerender.js; sign-ups: web/config.js).
export const LEGAL_UPDATED = '2026-12-21';
const help = '<a href="mailto:help@skillhawk.ai">help@skillhawk.ai</a>';

export const LEGAL = [
  { path: '/terms/', title: 'Terms and refunds', description: 'The terms for skillhawk.ai, Skillhawk Autopilot and Skillhawk Teams: licenses, payment, cancelling and the 30-day guarantee.', sections: [
    ['Who this is between', [`These terms are between you and Skillhawk AI ("we"), the seller named on your receipt and card statement. They cover skillhawk.ai, Skillhawk Autopilot and Skillhawk Teams. Questions: ${help}.`]],
    ['The free tools', ['The <code>skillhawk</code> command-line tool is open source under the MIT license, and that license governs it. The commands that make up Teams need a license key to run.']],
    ['Autopilot and Teams', ['A subscription gives you a license key.', [
      'Autopilot is for one person, on machines that person controls.',
      'Teams is for one company, for the number of developers you pay for.',
      'Do not resell a key, share it outside your company, or remove or get around the license check.']]],
    ['Payment and renewal', ['Stripe takes payment. Subscriptions renew each month or year, at the price you signed up for, until you cancel. The Autopilot founding price stays yours for as long as you stay subscribed. If we change a price for existing subscribers we will email you before it applies.']],
    ['Cancelling', [`Cancel any time from the link on your license key page or in your license email, or write to ${help}. You will not be charged again, and your key keeps working until the end of the period you paid for.`]],
    ['Refunds: the 30-day guarantee', [`If, in your first 30 days, Autopilot has not caught a billing problem, cut a repeated correction or shipped a skill with measured lift, write to ${help} and we will refund you.`, 'The guarantee covers Autopilot. To try Teams first, start with the 30-day pilot, which is credited to your first year.']],
    ['What the software can do on your machine', ['Autopilot starts by only telling you things. If you allow it to act, it can save snapshots, delete clutter, redact logs, stop processes, start the jobs you queue and, for failed CI, push a branch and open a draft pull request. It logs each action, and some cannot be undone, such as redacting a log. Keep your own backups.']],
    ['No warranty', ['The software and site are provided as they are, without warranty of any kind. Grades, security findings, cost figures and leak traces are aids to your judgment, not guarantees: a scan that finds nothing does not prove something is safe, and cost figures are estimates, not a bill. Nothing here limits rights you have by law that cannot be limited.']],
    ['Other companies\' names', ['Claude, Codex, Cursor, Gemini, GitHub Copilot and other names belong to their owners. Skillhawk is independent and not endorsed by them.']],
    ['Changes', ['When these terms change we update this page and its date. If a change affects a subscription you already have, we will email you first.']],
  ] },
  { path: '/privacy/', title: 'Privacy', description: 'What Skillhawk collects and what it does not: the checks run on your machine, the site has no cookies, and a license needs an email address.', sections: [
    ['The short version', ['The checks run on your machine and have no telemetry. Your code, chats and logs are not sent to us. We hold what is needed to sell and renew a license: your email address and your subscription.']],
    ['What the software sends', [[
      'The free checks send us nothing. Commands that call a model, a registry or an import source use the network for that, when you run them.',
      'Autopilot and Teams send your license key to our license server to renew it. The key contains your email address, plan and subscription number and, for Teams, your company name and seat count.',
      'Autopilot asks npm once a day whether a new version is out.',
      'If you connect Slack or ntfy, your alerts go there. Alerts can include project names, and an agent that is stuck includes the command it is asking to run. A sync repository or the CI fixer sends to the repository you choose.',
      'A Teams vault runs on your own server. We have no access to it.']]],
    ['When you buy', ['Stripe handles your payment, and we never see your full card number. We store your email address, Stripe customer and subscription numbers, plan, and paid-through date and, for Teams, your company name and number of developers. This is kept on Amazon Web Services in the United States, which also sends the license email.']],
    ['When you write to us', ['The contact form sends your name (if you give one), your email address and your message to our inbox, through Amazon Web Services. We use them only to answer you. To limit spam we keep a count against a hashed form of your network address for up to two days.']],
    ['When you visit the site', [[
      'No cookies. Cloudflare Web Analytics counts visits without identifying you.',
      'GitHub Pages hosts the site, and fonts load from Google Fonts and Fontshare, so those companies see your IP address as any website you visit would.',
      'If you join an email list, Buttondown stores your address. Every email has an unsubscribe link.',
      'If you sign in to a vault you run yourself, its token is stored in your browser only.']]],
    ['What we do not do', ['We do not sell your information, share it for advertising, or use it to train models.']],
    ['Seeing or deleting your information', [`Write to ${help} and we will send you what we hold about you, correct it or delete it. We may have to keep payment records for tax. Deleting the record of an active subscription ends its key renewals.`]],
    ['Changes', ['When this changes we update this page and its date.']],
  ] },
];
