import { EmailSender } from './../src/email/email-sender.js';

// The tests read the real Brevo key from .env. Without this, every test that
// registers a user would send a real email.
EmailSender.prototype.send = async () => {};
