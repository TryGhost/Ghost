# Mail delivery

GhostMailer sends transactional messages. Bulk delivery uses the Mailgun client
in the neighboring `mailgun` directory.

Member sign-in and confirmation messages use `mail.transactional_from`
(`mail__transactional_from` via environment) when configured, falling back to
`mail.from`. The members support address remains the Reply-To address for those
messages.

`formatAddressForDelivery` owns the Gmail display-name compatibility rule shared
by those delivery paths. General mailbox parsing and formatting live in
`@tryghost/parse-email-address/mailbox`, independently of Ghost settings and boot.

Sender helpers, newsletter rendering, Staff, Gifts and Welcome Emails currently
use the delivery formatter because their interfaces already return delivery
strings. This is a compatibility bridge: retain their escaping, checkmark removal
and cached string values during extraction. As those interfaces accept structured
mailboxes, move formatting to the transactional and bulk delivery adapters and
remove these earlier calls. The [mail shared module](../../../../shared/mail/README.md)
owns sender policy; the mail adapters own provider compatibility.
