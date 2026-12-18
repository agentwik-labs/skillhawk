// Site settings. Set signup.action to your email-list form endpoint to turn on sign-ups, for example Buttondown:
//   action: 'https://buttondown.com/api/emails/embed-subscribe/<your-username>'
// Until it is set, sign-up forms send people to `contact` instead, so nobody hits a dead end.
window.SKILLYARD_CONFIG = {
  signup: { provider: 'buttondown', action: 'https://buttondown.com/api/emails/embed-subscribe/jalil' },
  contact: { label: 'Follow @agentwik on X', url: 'https://x.com/agentwik' },
  // Stripe Payment Links. watch = Autopilot founding price ($9 a month, closes itself after 100 purchases). Empty: the buttons go to the reserve form instead.
  preorder: { watch: 'https://buy.stripe.com/dRm5kD0Yn4vzaew7MFcV202', watchMonthly: 'https://buy.stripe.com/dRm3cv22r2nrbiAc2VcV200', watchYearly: 'https://buy.stripe.com/eVq4gz0Yn0fjeuM4AtcV201', pro: '' },
};
