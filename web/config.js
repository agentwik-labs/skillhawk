// Site settings. Set signup.action to your email-list form endpoint to turn on sign-ups, for example Buttondown:
//   action: 'https://buttondown.com/api/emails/embed-subscribe/<your-username>'
// Until it is set, sign-up forms send people to `contact` instead, so nobody hits a dead end.
window.SKILLYARD_CONFIG = {
  // Off: nothing on the site shows a sign-up form now that Autopilot and Teams are on sale. To turn sign-ups back on, use a list named for the business.
  signup: { provider: 'buttondown', action: '' },
  contact: { label: 'Follow @agentwik on X', url: 'https://x.com/agentwik' },
  // The contact form (/contact/) posts here: the license server's /contact route, which emails the support inbox.
  contactApi: 'https://ybu0qxsbsc.execute-api.us-east-1.amazonaws.com/contact',
  // Stripe Payment Links. watch = Autopilot founding price ($9 a month, closes itself after 100 purchases). Empty: the buttons go to the reserve form instead.
  preorder: { watch: 'https://buy.stripe.com/dRm5kD0Yn4vzaew7MFcV202', watchMonthly: 'https://buy.stripe.com/dRm3cv22r2nrbiAc2VcV200', watchYearly: 'https://buy.stripe.com/eVq4gz0Yn0fjeuM4AtcV201', pro: '',
    // Teams links (per developer; the buyer sets the number at checkout). Printed by stripe-setup.mjs in skillhawk-watch.
    // While teamsMonthly is empty the whole site says waitlist and pilot; once it is set, the site sells Teams.
    teamsMonthly: 'https://buy.stripe.com/3cIdR99uT8LPbiA1ohcV203', teamsYearly: 'https://buy.stripe.com/aFa7sL0YnaTXaew3wpcV204' },
};
