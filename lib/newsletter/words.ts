/** Every word the newsletter feature shows people. Proposed copy: the client signs it off. */

export const EMAIL_FOOTER = {
  text: "You're receiving this because you joined the HAYDA SKINCo. list.",
  link: "Unsubscribe",
}

export const UNSUBSCRIBE_PAGE = {
  title: "Unsubscribe from HAYDA SKINCo. emails?",
  button: "Unsubscribe",
  done: "You're unsubscribed. You won't get sales or news emails from us. Order emails still come as usual.",
  // "send us a message" links to /contact.
  bad: {
    before: "This unsubscribe link isn't valid. You can turn off these emails in your account settings, or ",
    link: "send us a message",
    after: " and we'll remove you.",
  },
}

export const ACCOUNT_TOGGLE = {
  label: "Sales, news and events",
  desc: "Sale announcements, new arrivals and HAYDA SKINCo. events",
  unreadable: "Couldn’t load your newsletter setting. Reload to try again.",
}

/** The error saved on a send row for an address that unsubscribed after it was claimed. */
export const SKIPPED_UNSUBSCRIBED_ERROR = "No longer on the list."

export const ADMIN_WORDS = {
  nav: "Newsletter",
  newEmail: "New email",
  subject: "Subject",
  preheader: "Preview line (shown in the inbox)",
  eyebrow: "Small heading",
  title: "Title",
  body: "Message",
  buttonLabel: "Button text (optional)",
  buttonUrl: "Button link (optional)",
  image: "Image (optional)",
  saveDraft: "Save draft",
  sendTest: "Send test to me",
  send: (n: number) => `Send to ${n.toLocaleString("en-NG")} subscribers`,
  confirm: (n: number) => `Type SEND to email ${n.toLocaleString("en-NG")} people. This can't be undone.`,
  confirmWord: "SEND",
  sending: (done: number, n: number) => `Sending ${done.toLocaleString("en-NG")} of ${n.toLocaleString("en-NG")}…`,
  paused: (left: number) => `Paused. ${left.toLocaleString("en-NG")} not sent yet.`,
  resume: "Resume",
  sent: (n: number) => `Sent to ${n.toLocaleString("en-NG")}.`,
  status: { draft: "Draft", sending: "Sending", sent: "Sent" },
  refused: "The email service refused this batch, so nothing was sent. Press Resume to try again.",
  noAnswer: (minutes: number, othersRemain: boolean) =>
    `The email service didn't answer. This batch may already have gone out, so it is held for about ${minutes} minutes and then retried. ` +
    (othersRemain
      ? "Resume carries on with the other addresses meanwhile."
      : `Press Resume in about ${minutes} minutes.`),
  held: (left: number, minutes: number) =>
    `Everything else is done. ${left.toLocaleString("en-NG")} not sent yet: the last batch is held in case it already went out. Press Resume in about ${minutes} minutes.`,
  notRecorded: (minutes: number) =>
    `This batch could not be recorded, so it is held for about ${minutes} minutes and then retried. Resume carries on with the other addresses meanwhile.`,
  busy: "This batch is already being sent by another request. Wait a moment, then press Resume.",
  failed: (n: number) => `${n.toLocaleString("en-NG")} could not be sent`,
  skipped: (n: number) => `${n.toLocaleString("en-NG")} skipped: unsubscribed`,
  counting: "Counting subscribers…",
  countFailed: "Could not count subscribers. Reload to try again.",
  sendUncounted: "Send",
  nothingToSend: "Nothing to send: there are no active subscribers.",
  emptyHistory: "No emails sent yet.",
  draftSaved: "Draft saved.",
  testSent: (email: string) => `Test sent to ${email}.`,
  testFailed: (reason: string) => `Test not sent: ${reason}. Check the sender settings and try again.`,
}

export const INBOX_WORDS = {
  unsubscribe: "Unsubscribe",
  unsubscribedOn: (date: string) => `Unsubscribed ${date}`,
  unsubscribedCount: (n: number) => `${n.toLocaleString("en-NG")} unsubscribed`,
}
