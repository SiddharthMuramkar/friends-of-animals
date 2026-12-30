import type { HelpSection } from "./types";

/** A part of the guide: a heading in the contents list on /help. */
export type HelpGroup = {
  id: string;
  title: string;
  sections: readonly HelpSection[];
};

/**
 * The site guide, in the order /help shows it. Every sentence is something
 * the site does or its published copy says: no fee, date, time or promise
 * that isn't already on a page. When a journey changes, change it here too.
 */
export const HELP_GROUPS: readonly HelpGroup[] = [
  {
    id: "start",
    title: "Start here",
    sections: [
      {
        id: "who-we-are",
        title: "Who runs this website",
        route: "/about",
        intro: [
          "Friends of Animals, called FOA for short, runs this website. We want children to grow up kind to animals. Children make art, essays and films about animals, schools hold the competitions, and the best work goes into a public gallery.",
          "We are not a shelter. We don’t rescue, treat or keep animals. We help you find people who do.",
        ],
        notes: [
          "Our registered name and registration details are on [[nav.links.about]] and [[nav.links.donate]]. If a line there says it is still to be confirmed, it isn’t confirmed yet.",
          "Reading this website is free and needs no account.",
        ],
      },
      {
        id: "find-your-way",
        title: "Finding your way around",
        route: "/",
        intro: [
          "The menu is at the top of every page. On a phone, press [[nav.menu]] to open it. More pages are listed at the very bottom of each page.",
        ],
        notes: [
          "For competitions, press [[nav.primary.takePart]]. For a vet, shelter or rescuer, press [[nav.primary.animalHelp]].",
          "Once you are signed in, [[nav.workspace]] opens your own pages: your competitions, messages, certificates and settings.",
          "To have a page read out, press [[common.readAloud.listen]]. It is on [[nav.links.help]], [[nav.links.hurtAnimal]], the class pack and our stories. If your phone or computer has no voice for it, the button isn’t shown; its own screen reader can still read every page.",
          "To make the words bigger, use your browser’s zoom. On a computer hold Ctrl (or Cmd on a Mac) and press the plus key. Our pages keep working at twice the size.",
        ],
      },
      {
        id: "write-to-us",
        title: "Asking a person for help",
        route: "/contact",
        intro: [
          "Our team reads every message and aims to reply within 2 working days.",
        ],
        steps: [
          "Open [[nav.links.contact]].",
          "Choose what your message is about, so it reaches the right person.",
          "Write your question. If you have one, add your school’s registration reference, your registration number or your receipt number.",
          "Press [[contactForm.send]]. We reply by email.",
        ],
        notes: [
          "Please don’t put card numbers, bank passwords or sign-in codes in a message. We never ask for them.",
          "If you are worried about a child, don’t use this form. See “If you are worried about a child” in this guide.",
        ],
        needs: ["contactForm"],
        closed:
          "The message form is closed just now. The [[nav.links.contact]] page shows the other ways to reach us, and you can start an email with what it is about, for example “Schools: our school in Pune”. If a child is in danger, call 112, or Childline on 1098.",
      },
    ],
  },
  {
    id: "accounts",
    title: "Your account",
    sections: [
      {
        id: "create-account",
        title: "Creating an account",
        route: "/sign-up",
        intro: [
          "You need an account to register a school, enter a competition, adopt an animal or volunteer. It is free. There is no password to remember.",
        ],
        steps: [
          "Open [[nav.links.signUp]].",
          "If you see [[auth.google.continue]] and you use Gmail, press it and choose your Google account. That is the quickest way.",
          "Or type your name and your email address, and press [[auth.form.sendCode]].",
          "Open your email and find our message. It has a 6-digit code.",
          "Type the code on the page and press [[auth.form.signUp]].",
        ],
        notes: [
          "The box about news and updates is optional. You can leave it empty.",
          "The code only works for a short time. The page says how many minutes.",
          "Use an email address you can open now. For a school, use one that will stay with the teacher in charge.",
        ],
        needs: ["signUp"],
        closed:
          "Creating a new account is closed just now. If you have an invitation from us or from a school, open the link in it and use the email address it was sent to. Without an account you can still read everything here, look for animal help, and see the gallery and the competitions.",
      },
      {
        id: "sign-in",
        title: "Signing in",
        route: "/sign-in",
        steps: [
          "Press [[nav.links.signIn]].",
          "If you joined with Google, press [[auth.google.continue]].",
          "Otherwise type your email address and press [[auth.form.sendCode]].",
          "Type the 6-digit code from our email and press [[auth.form.signIn]].",
        ],
        notes: [
          "We send a new code each time. We never ask you to tell anyone the code, not even us.",
          "On a shared computer, sign out when you finish.",
        ],
      },
      {
        id: "sign-in-problems",
        title: "If you can’t sign in",
        route: "/sign-in",
        notes: [
          "No email? Wait a few minutes, then look in your spam or junk folder. Check that you typed the address correctly: press [[auth.form.changeEmail]] to fix it.",
          "Code doesn’t work? Use the newest email, because a new code replaces the old one. Press [[auth.form.resend]] for another.",
          "Asked for several codes? You may have to wait a few minutes before the next one.",
          "Not sure which address you joined with? Try each one. After you type the code, the page says if there is no account for it.",
          "Signed in already, and want to know which address it is? Open [[workspace.links.sessions]]. The first line shows it.",
          "Signed out by itself? For safety, a sign-in ends after a while. Sign in again and carry on.",
          "Lost the email address you joined with? Write to us. We will check who you are before we change anything.",
        ],
      },
      {
        id: "my-workspace",
        title: "Your own pages after you sign in",
        route: "/dashboard",
        intro: [
          "Press [[nav.workspace]] at the top of the page. It lists everything that is yours.",
        ],
        notes: [
          "[[workspace.links.participation]] and [[workspace.links.entries]]: competitions you entered and work you sent.",
          "[[workspace.links.certificates]]: certificates to download.",
          "[[workspace.links.institutionApplication]] or [[workspace.links.institution]]: your school.",
          "[[workspace.links.inbox]]: every message we sent you.",
          "[[workspace.links.organisation]]: your NGO or rescue listing.",
        ],
      },
      {
        id: "change-details",
        title: "Changing your details",
        route: "/dashboard/privacy/new",
        intro: [
          "Some details can’t be changed with a button, because certificates and age groups depend on them.",
        ],
        notes: [
          "Your name, date of birth or email address: sign in, open [[workspace.links.privacyRequests]], press [[privacyRequests.list.new]] and choose [[privacyRequests.types.correction]]. Say what is wrong and what it should say.",
          "A date of birth can’t be changed on the site, not even by you. Ask us.",
          "Your NGO listing: open [[workspace.links.organisation]], choose the listing and press [[directory.listing.edit]].",
          "Your school’s address, phone or principal: write to us with your Institution ID.",
        ],
      },
      {
        id: "messages-from-us",
        title: "Emails and messages from us",
        route: "/account/notifications",
        notes: [
          {
            needs: "emails",
            open: "Every message we send is also in [[workspace.links.inbox]], so nothing is lost if an email goes missing.",
            closed:
              "Every message we send is in [[workspace.links.inbox]]. Look there: most of them may not come by email yet.",
          },
          "To choose how we send messages, open [[workspace.links.notifications]] and press [[notificationSettings.save]].",
          "To start or stop news and updates, open [[workspace.links.consents]]. Emails about your account, such as sign-in codes and receipts, still come.",
          "We don’t send text messages (SMS) yet. If a text claims to be from us, don’t press its link.",
        ],
      },
      {
        id: "keep-account-safe",
        title: "Keeping your account safe",
        route: "/account/sessions",
        notes: [
          "Lost your phone, or used a shared computer? Open [[workspace.links.sessions]] and press [[account.sessions.everywhere]].",
          "For extra safety, open [[workspace.links.security]] and add your fingerprint, face or screen lock (a passkey), or an authenticator app. This is a choice for most people. FOA staff must have it.",
          "Nobody from FOA will ever ask for your code, your card number or your bank password.",
        ],
      },
    ],
  },
  {
    id: "schools",
    title: "Schools and teachers",
    sections: [
      {
        id: "school-overview",
        title: "How a school takes part",
        route: "/schools",
        intro: [
          "One teacher can do all of this. We call that teacher the coordinator.",
        ],
        steps: [
          "Create an account and register your school.",
          "Wait for us to check the school.",
          "Register the school for a competition.",
          "Add your students, one by one or from a sheet.",
          "Pay the fee if there is one, or confirm the students if it is free.",
          "Hold the competition in class and upload the students’ work.",
          "Judge the first round in school and send us your shortlist.",
        ],
        notes: [
          "We give you the theme, the rules, a judging guide and certificates.",
          "Every student who takes part gets a participation certificate.",
          "A college or university can take part in the same way.",
        ],
      },
      {
        id: "register-school",
        title: "Registering your school",
        route: "/institutions/register",
        intro: [
          "The form takes one sitting if you have these ready: the school’s full address and PIN code, the office email and mobile number, the principal’s name, email and mobile number, the mobile number of the person in charge, and roughly how many students may take part.",
        ],
        steps: [
          "Sign in.",
          "Open [[nav.links.schools]] and press [[schools.contact.registerCta]].",
          "Fill in the form. A guess is fine for the number of students.",
          "Press [[institutions.register.submit]].",
        ],
        notes: [
          "Tell your principal first. We may write to them to confirm.",
          "The person who sends the form becomes the school’s admin on this site once we have checked the school. They can then invite other teachers.",
          "Phone numbers must be Indian mobile numbers with 10 digits.",
        ],
        needs: ["signUp"],
        closed:
          "You need an account to register a school, and creating a new account is closed just now. If you already have one, sign in and open [[nav.links.schools]]. If not, write to us with your school’s name and city. Meanwhile, the free class pack and the animal lessons need no account.",
      },
      {
        id: "school-check",
        title: "Waiting for us to check the school",
        route: "/institution",
        intro: [
          "A person on our team checks every school, usually by asking the principal. We aim to do it within 2 working days, and it can take a few days longer. There is nothing for you to do while you wait.",
        ],
        notes: [
          "To see where it is, sign in and open [[workspace.links.institutionApplication]].",
          "[[institutions.status.pending_verification]] means we haven’t finished. [[institutions.status.verified]] means you can go on.",
          "[[institutions.status.rejected]] means we couldn’t accept it. The page shows our note. Correct the details and press [[institutions.mine.registerAgain]].",
          {
            needs: "emails",
            open: "We send you a message when it is done. It goes to your email and to [[workspace.links.inbox]].",
            closed:
              "When it is done, a message is waiting in [[workspace.links.inbox]]. Look there every day or two: it may not come by email yet.",
          },
          "It helps to tell the principal and the school office to expect a message from us.",
        ],
      },
      {
        id: "invite-teachers",
        title: "Inviting other teachers to help",
        route: "/institution/coordinators",
        intro: [
          "Once your school is checked, its admin can invite other teachers as coordinators.",
        ],
        steps: [
          "Open [[workspace.links.coordinators]].",
          "Type the teacher’s email address and press [[coordinators.manage.invite]].",
          "Ask the teacher to open the link in the email and sign in with that same address.",
        ],
        notes: [
          "The link works for 7 days. After that, send a new one.",
          "A coordinator can register the school for competitions, add students, pay fees and upload work. Only the admin can invite or remove coordinators.",
          "If a teacher leaves the school, remove them on the same page.",
        ],
        needs: ["emails"],
        closed:
          "Invitations go by email, and we can’t send those yet. Until we can, one teacher can do everything for the school from the account that registered it. If more teachers need their own, write to us with your Institution ID.",
      },
      {
        id: "school-enters-competition",
        title: "Registering your school for a competition",
        route: "/institution/competitions",
        steps: [
          "Sign in and open [[workspace.links.institutionCompetitions]].",
          "Find the competition and press [[institutionRegistration.competitions.register]] next to it.",
          "Press [[institutionRegistration.competitions.students]] to go to your student list.",
        ],
        notes: [
          "Your school must be checked first.",
          "You get a registration reference. Quote it when you write to us about this competition.",
          "The judging guide for your competition is on [[workspace.links.dashboard]].",
        ],
        needs: ["competitionOpen"],
        closed:
          "No competition is taking registrations just now. You can still register your school, so it is checked and ready. Look at [[nav.links.competitions]] for what is coming and its dates.",
      },
      {
        id: "school-declaration",
        title: "The school’s declaration and parents’ consent",
        route: "/institution/registrations/[ref]",
        intro: [
          "Before students can be confirmed, the school records that it has read our declaration about children taking part and being judged.",
        ],
        steps: [
          "Open [[workspace.links.institutionCompetitions]] and press [[institutionRegistration.competitions.students]] for the competition.",
          "On your student list, find the box [[adminConsentForms.coordinator.declaration]]. Read the declaration, then press [[adminConsentForms.coordinator.declare]].",
          {
            needs: "emails",
            open: "To ask a parent whether the child’s work may be shown in public, press [[coordinatorConsents.manage]] on the same page, then [[coordinatorConsents.send]] next to that student.",
          },
        ],
        notes: [
          "A child can take part even if the parent says no to showing the work in public. These are separate choices.",
          {
            needs: "emails",
            open: "The parent’s link works for 7 days. Sending a new one cancels the old one.",
            closed:
              "Asking a parent whether the work may be shown in public goes by email, and we can’t send those yet. Until a parent agrees, the work isn’t shown.",
          },
          {
            needs: "consentUploads",
            open: "If a parent signed a paper form, find the student on your student list, press [[adminConsentForms.coordinator.upload]] and add a clear scan or photo.",
            closed:
              "If a parent signed a paper form, keep it safe at school. It can’t be added to the site yet.",
          },
          "A parent can change their mind later. See “If a parent changes their mind” in this guide.",
        ],
        needs: ["schoolStudents"],
        closed:
          "Collecting consent through schools is paused just now. You can still register your school, and add students while a competition’s registration is open, but they can’t be confirmed yet. Write to us and we will tell you what to do next.",
      },
      {
        id: "add-student",
        title: "Adding students one by one",
        route: "/institution/registrations/[ref]/students/new",
        intro: [
          "Best for a small group. For a whole class, use a sheet instead.",
        ],
        steps: [
          "Open [[workspace.links.institutionCompetitions]] and press [[institutionRegistration.competitions.students]] for the competition.",
          "Press [[institutionRegistration.students.add]].",
          "Type the student’s full name, as it should look on the certificate, and their date of birth.",
          "For a student under 18, add a parent or guardian’s name and mobile number, and say whether they are a parent or legal guardian. For a student of 18 or over, add the student’s own mobile number.",
          "Press [[institutionRegistration.newStudent.submit]].",
        ],
        notes: [
          "Class, roll number and the parent’s email are optional. Leave the address empty: we use the school’s.",
          "The age group is worked out from the date of birth, so check it against the school record.",
          "Added someone by mistake? Press [[institutionRegistration.students.withdraw]] next to their name while registration is open.",
          "Tell parents what you are sharing and why before you type it in. The class pack has a list to send home.",
        ],
        needs: ["competitionOpen"],
        closed:
          "Students can be added only while a competition’s registration is open, and none is open just now. Your school can still register and be checked, and you can collect the details from parents in advance: the class pack has a list. See [[nav.links.competitions]] for dates.",
      },
      {
        id: "add-students-sheet",
        title: "Adding a whole class from a sheet",
        route: "/institution/registrations/[ref]/import",
        steps: [
          "Open your student list and press [[studentImport.dashboardLink]].",
          "Press [[studentImport.template.download]] and open the file in Excel or Google Sheets.",
          "Fill in one row for each student. Don’t change the top row.",
          "Save it as a CSV file. In Excel choose Save As, then “CSV UTF-8 (Comma delimited)”. In Google Sheets choose File, Download, then “Comma Separated Values”.",
          "Choose the file on our page and press [[studentImport.upload.submit]].",
        ],
        notes: [
          "Some rows may not go in. The page lists them and says what to fix. Press [[studentImport.result.download]], correct those rows and upload that file.",
          "Nobody is added twice, so you can safely upload a corrected sheet again.",
          "Write dates with the day first, like 01/06/2017, or like 2017-06-01.",
          "A normal Excel file (.xlsx) won’t work. It must be saved as CSV.",
          "One file can hold up to 1,000 students.",
        ],
        needs: ["competitionOpen"],
        closed:
          "A sheet can be uploaded only while a competition’s registration is open, and none is open just now. Your school can still register and be checked. You can start a list with each student’s full name, date of birth, and a parent’s name and mobile number.",
      },
      {
        id: "school-fees",
        title: "Paying fees, or confirming a free competition",
        route: "/institution/registrations/[ref]/pay",
        intro: [
          "Students are not confirmed until this step is done, even when the competition is free. Many schools miss it.",
        ],
        steps: [
          "Open your student list. A box about fees shows how many students are waiting.",
          "Press the button in that box.",
          "Check the number of students and the total.",
          "If it is free, press the button to confirm. If there is a fee, press the pay button and finish on the Razorpay payment page.",
        ],
        notes: [
          "Each confirmed student gets a registration number.",
          "Students you add later need this step again.",
          "The competitions in our first pilot are free. The competition’s own page always shows the fee.",
          "If money left your account but the page still says waiting, don’t pay again. Wait a few minutes, open the page again, then write to us with your registration reference.",
        ],
        needs: ["schoolStudents"],
        closed:
          "Confirming school students is paused just now, so please don’t pay anything. Your list is safe. Write to us with your registration reference and we will tell you when it opens.",
      },
      {
        id: "school-uploads",
        title: "Uploading your students’ work",
        route: "/institution/registrations/[ref]/submissions",
        steps: [
          "Take a clear photo or scan of each piece of work, in good light, with the whole page showing.",
          "Open your student list and press [[institutionSubmissions.roster.dashboardLink]].",
          "Next to a student, press [[institutionSubmissions.roster.action.submit]].",
          "Add the title and a short description, choose the file and send it.",
        ],
        notes: [
          "Only confirmed students can have work uploaded.",
          "The page shows the closing time. After it, nothing can be added or replaced.",
          "We check each file for safety. If a picture is refused, press [[institutionSubmissions.roster.action.retry]].",
          "Some competitions take uploads only for the school’s shortlist. The page tells you if yours is one.",
          "After the event, one coordinator presses [[institutionSubmissions.roster.conduct.link]] to say how it was run.",
        ],
        needs: ["schoolStudents", "uploads"],
        closed:
          "Uploading school work is not open just now. Keep the originals flat, dry and safe, with each student’s name on the back, and write to us with your registration reference.",
      },
      {
        id: "school-round",
        title: "Judging in school and sending your shortlist",
        route: "/institution/registrations/[ref]/school-round",
        steps: [
          "Read the judging guide, so that every school judges in the same way.",
          "After uploads close, press [[institutionSubmissions.roster.schoolRound.link]].",
          "Write who judged and press [[schoolRound.panel.save]].",
          "Choose your shortlist and any school positions, and press [[schoolRound.shortlist.save]].",
          "Press [[schoolRound.finalise.conductLink]] and finish that form. It says that every student did their own work, in the way the rules ask.",
          "Check everything, read the statement, tick [[schoolRound.finalise.attest]], then press [[schoolRound.finalise.submit]].",
        ],
        notes: [
          "You can’t change the panel or the shortlist after the last step.",
          "The page shows how many entries you may shortlist in each category.",
          "If you find a mistake after finalising, write to us straight away.",
        ],
        needs: ["schoolStudents"],
        closed:
          "The school round is paused just now. Your students’ entries stay as they are. Write to us with your registration reference.",
      },
      {
        id: "class-pack",
        title: "A free lesson for your class",
        route: "/schools/class-pack",
        intro: [
          "The class pack is one lesson about living safely and kindly with street animals. It has a 30-minute plan, a worksheet, a poster, and a list of what to collect from parents.",
        ],
        notes: [
          "It is free and needs no account. It prints on plain A4 paper in black and white.",
          "You don’t have to enter a competition to use it.",
        ],
      },
    ],
  },
  {
    id: "taking-part",
    title: "Competitions, results and certificates",
    sections: [
      {
        id: "see-competitions",
        title: "Finding a competition",
        route: "/competitions",
        intro: [
          "Each competition has its own page with the theme, the age groups, what you may use, the fee, the dates and how to send your work.",
        ],
        notes: [
          "All dates and times are Indian time.",
          "If you are at school, ask your teacher first. Schools can enter many students together, and they judge the first round.",
          "Some competitions take schools only. The page says so.",
          "You can enter once in each category.",
          "The work must be your own. Never chase, hold or disturb an animal for a photo or film.",
        ],
      },
      {
        id: "enter-yourself",
        title: "Entering on your own, if you are 18 or over",
        route: "/participant/register/[slug]",
        steps: [
          "Sign in, or create an account.",
          "Open the competition’s page and press [[competitions.detail.routes.self.register]].",
          "Fill in your name, date of birth, mobile number and address details.",
          "Read what you are agreeing to and tick the boxes you agree with. Showing your work in public is a separate choice.",
          "Press [[participant.register.submit]].",
          "On the next page, confirm your free place, or pay the fee if there is one.",
        ],
        notes: [
          "You get an FOA Participant ID and, once your place is confirmed, a registration number.",
          "Your competitions are listed under [[workspace.links.participation]].",
          "Check your date of birth before you send it. It can’t be changed on the site later.",
        ],
        needs: ["competitionOpen"],
        closed:
          "No competition is taking registrations just now. [[nav.links.competitions]] shows what is coming and what has finished. You can create an account now, so you are ready.",
      },
      {
        id: "under-18",
        title: "Entering without a school, if you are under 18",
        route: "/guardian",
        intro: [
          "A parent or guardian must agree first. Under 13, they do everything for you. From 13 to 17, you can have your own login, joined to theirs.",
        ],
        steps: [
          "The parent creates an account, opens [[workspace.links.children]] and presses [[guardian.home.notRegistered.action]].",
          "They fill in their name and press [[guardian.register.submit]]. They type the 6-digit code we email them.",
          "They press [[guardian.home.addChild]], fill in the child’s name and date of birth, and press [[guardian.newChild.submit]].",
          "They open the competition’s page, press [[competitions.detail.routes.self.register]] and choose the child.",
          "They read what they are agreeing to, tick the boxes they agree with, and send the form. Then they confirm the free place, or pay the fee.",
        ],
        notes: [
          "For a teenager’s own login, the parent opens the child’s page and presses [[guardian.child.invite.submit]]. The link works for 7 days and must go to the teenager’s own email address.",
          "Teachers don’t need any of this for their students. The school route is separate.",
          "If you are a child reading this, please show it to a grown-up at home.",
        ],
        needs: ["childAccounts", "emails"],
        closed:
          "Under 18s can’t enter on their own yet. For now, please enter through your school: ask a teacher to open [[nav.links.schools]]. Parents can’t add children to the site yet either.",
      },
      {
        id: "send-your-work",
        title: "Sending your work",
        route: "/participant/entries/new",
        steps: [
          "Open [[workspace.links.participation]].",
          "Find the competition and press the button to submit work.",
          "Choose what kind of work it is, and give it a title and a short description.",
          {
            needs: "uploads",
            open: "Choose your file. For an essay you can also type it on the page.",
            closed:
              "Type your essay on the page. Pictures and other files can’t be sent yet.",
          },
          "Press [[entries.form.submit]].",
        ],
        notes: [
          "Your place must be confirmed first, even in a free competition.",
          {
            needs: "uploads",
            open: "Pictures can be JPEG, PNG, WebP or HEIC, which covers most phone photos. The form says which other files it takes, and the largest size.",
            closed:
              "Made a drawing, a craft or a photo? Keep it flat, dry and safe. The entry form will say when files can be sent.",
          },
          "We check every file before it counts. You can see where it is under [[workspace.links.entries]].",
          "You can replace your work until the closing time shown on the page.",
          "On a slow connection, use Wi-Fi for a video, and keep the page open until it finishes.",
        ],
      },
      {
        id: "upload-problems",
        title: "If your file won’t go through",
        route: "/participant/entries",
        notes: [
          "“Too large”: take the photo again at a lower quality, or make the video shorter.",
          "“Not sharp enough” or too few pixels: use the camera’s normal photo setting, not a screenshot or a picture sent through a chat app, which shrinks it.",
          "[[entries.status.processing]]: we are still checking. This is normal. Come back in a few minutes.",
          "[[entries.status.rejected]] or [[entries.status.failed]]: open the entry and try another file before the closing time.",
          "Still stuck and the closing time is near? Write to us, and say which competition it is and what the page says.",
        ],
        needs: ["uploads"],
        closed:
          "Pictures and other files can’t be sent just now, so it isn’t something you did. An essay can still be typed on the page. Keep your work safe, and write to us if the closing time is near.",
      },
      {
        id: "post-original",
        title: "If we ask for the original artwork",
        route: "/dashboard/artwork",
        intro: [
          "We may ask some finalists to post the original drawing or craft, so that judges can see it. Please don’t post anything until we ask.",
        ],
        steps: [
          "Open [[workspace.links.artwork]]. A school opens [[workspace.links.institutionArtwork]].",
          "Follow the packing instructions there. They show the address, the last day to send, and who pays for postage.",
          "Write the Artwork ID on the parcel.",
          "After you post it, add the courier’s name and tracking number, and press [[artwork.dispatch]].",
        ],
        notes: [
          "Keep the original flat, dry and safe until the results are out.",
          "We never charge you to get your work back.",
        ],
      },
      {
        id: "results",
        title: "Results",
        route: "/competitions/[slug]/results",
        intro: [
          "When results are ready, they are on the competition’s own page.",
          {
            needs: "emails",
            open: "We also email people who gave us an email address. If your child took part through school, the teacher can tell you too.",
            closed:
              "If your child took part through school, the teacher can tell you too.",
          },
        ],
        notes: [
          "The public page shows only people who agreed to be named, or whose parent agreed. If a name is missing, that may be why.",
          "Your own result is under [[workspace.links.participation]], even when it isn’t shown in public.",
          "Children are named in public by first name and initial only.",
          "The dates are on the competition’s page. We can’t tell anyone a result early.",
        ],
      },
      {
        id: "certificates",
        title: "Getting a certificate",
        route: "/dashboard/certificates",
        steps: [
          "Sign in and open [[workspace.links.certificates]]. A school opens [[workspace.links.institutionCertificates]].",
          "Find the certificate and press [[certificates.download]].",
          "Save it or print it on A4 paper.",
        ],
        notes: [
          "Everyone who takes part gets a participation certificate. It is made when the results come out, not on the day of the competition.",
          "If you entered through your school, ask your teacher. The school downloads its students’ certificates.",
          "If it says the file is being made, come back later.",
          "Name spelt wrong? Write to us with the certificate number and the correct spelling.",
        ],
      },
      {
        id: "check-certificate",
        title: "Checking that a certificate is real",
        route: "/verify",
        steps: [
          "Open [[nav.links.verify]].",
          "Type the number printed on the certificate, or scan its QR code with your phone.",
          "Press [[certificates.lookup]].",
        ],
        notes: [
          "The number looks like FOA-C-27-9XQ4M2T7KD.",
          "You don’t need an account.",
          "[[certificates.revoked]] means the certificate is no longer valid.",
        ],
      },
      {
        id: "gallery",
        title: "The gallery",
        route: "/gallery",
        intro: [
          "The gallery shows work whose maker, or whose parent, agreed to show it.",
        ],
        notes: [
          "If something in a picture or its story worries you, open the picture and press [[gallery.report]]. You don’t have to give your name.",
          "To take your own work down, see “If a parent changes their mind”, or write to us.",
        ],
      },
      {
        id: "change-consent",
        title: "If a parent changes their mind",
        route: "/guardian-withdrawal",
        intro: [
          "A parent or guardian can stop a child taking part through school, or stop the child’s work being shown. No account is needed.",
        ],
        steps: [
          "Open [[schools.contact.withdrawal]].",
          "Type the email address you gave the school, and press [[guardianConsent.withdrawal.online.sendCode]].",
          "Type the 6-digit code we email you. It works for 10 minutes.",
          "Choose the child and what you want to stop.",
        ],
        notes: [
          "If you gave the school only a phone number, or the page can’t send a code, ask the school or write to us.",
          "If you added your child here yourself, open [[workspace.links.children]], then the child, then their consents, and press [[childConsents.withdraw]].",
          "An adult who entered on their own can stop their work being shown under [[workspace.links.consents]].",
          "Work we already shared on social media is taken down by a person, so it can take a little longer.",
        ],
      },
    ],
  },
  {
    id: "animals",
    title: "Animals that need help or a home",
    sections: [
      {
        id: "hurt-animal",
        title: "If you find a hurt animal",
        route: "/hurt-animal",
        intro: [
          "Open the hurt animal page. Choose the kind of animal, and it shows short steps and numbers to call.",
          "If the animal has hurt a person, help the person first. For a snakebite or a badly hurt person, call 112.",
        ],
        notes: [
          "We don’t have a rescue team or an ambulance, and telling this website does not send help. Please call a vet or a local rescuer.",
          "Children should fetch a grown-up and stay back.",
          "Wild animals and birds need the Forest Department. Never keep one at home.",
          "You can print the page and keep the numbers by the door.",
        ],
      },
      {
        id: "find-animal-help",
        title: "Finding a vet, shelter or rescuer near you",
        route: "/ngos",
        steps: [
          "Open [[nav.links.ngos]].",
          "Type your PIN code, or a city or state.",
          "Choose the kind of help you need, and how far away it may be.",
          "Press [[directory.search.form.submit]].",
        ],
        notes: [
          "We check every group before we list it. That is not a promise about its work, or that someone will be free to come.",
          "Nothing near you? Choose a longer distance, or any service.",
          "Our list is still growing. If it is empty for your area, call a local vet, or see the numbers on the hurt animal page.",
          "Ask about any cost before the animal is treated.",
        ],
      },
      {
        id: "list-your-ngo",
        title: "Adding your NGO, shelter or rescue work",
        route: "/ngos/register",
        intro: [
          "NGOs, shelters, rescue groups, rescuers who work alone and foster carers can all be listed.",
        ],
        steps: [
          "Sign in, or create an account.",
          "Open the form and fill in what you do, where you are and how people can reach you.",
          "Press [[directory.register.submit]].",
          {
            needs: "uploads",
            open: "Open [[workspace.links.organisation]], choose your listing, and add proof: press [[directory.listing.documents.submit]].",
            closed:
              "Proof can’t be added to the site yet. Keep it ready: we will ask you for it.",
          },
        ],
        notes: [
          "Proof can be a registration certificate, or an identity document if you work alone. A PDF, JPEG or PNG of up to 10 MB. Only FOA staff can see it.",
          "If you work alone, we show only your town and PIN code, not your home address.",
          "You choose which phone number and email the public can see.",
          "To change something later, press [[directory.listing.edit]]. If you change the name or type, we check the listing again.",
        ],
      },
      {
        id: "list-animal",
        title: "Listing an animal for adoption",
        route: "/organisation",
        intro: [
          "Only groups and rescuers we have checked can list an animal. If you have found an animal and can’t keep it, look for a group near you and ask them.",
        ],
        steps: [
          "Open [[workspace.links.organisation]], choose your listing, and open its animals.",
          "Press [[adoption.manage.list.add]].",
          "Describe the animal honestly, including any illness, and press [[adoption.manage.new.submit]].",
          {
            needs: "uploads",
            open: "Add a photo with a short description.",
            closed:
              "A listing needs a photo before it can be published, and photos can’t be added yet. Keep it as a draft until then.",
          },
          "When you are ready, publish it from the animal’s page.",
        ],
        notes: [
          "A draft is private until you publish it.",
          "Our adoption coordinator reads each application first. If it looks right, they share the person’s contact details with you.",
        ],
      },
      {
        id: "adopt",
        title: "Adopting an animal",
        route: "/adopt",
        steps: [
          "Open [[nav.links.adopt]]. Choose the kind of animal and your state, and press [[adoption.browse.filters.apply]].",
          "Open an animal’s page and read all of it.",
          "Sign in and press the button to apply.",
          "Tell us about your home and why you would like this animal.",
          "Wait for our adoption coordinator to read it. If it looks like a good match, the group that cares for the animal will contact you.",
        ],
        notes: [
          "You must be 18 or over. Children, please ask a grown-up at home.",
          "See where your application is under [[workspace.links.adoptions]]. You can withdraw it there.",
          "The group decides, not this website. Meet the animal before you say yes.",
          "If no animals are listed, none is waiting through us now. A group near you may know of one.",
        ],
      },
      {
        id: "street-animals",
        title: "Living with street animals",
        route: "/awareness",
        intro: [
          "Our awareness page is for children and grown-ups together. It shows how to be a good neighbour to street dogs, cats, cows, crows and more.",
        ],
        notes: [
          "The main rule for children: never touch an animal you don’t know, and never go near one that is eating, sleeping, hurt or with babies.",
          "If a dog comes close: stand still like a tree, look at the ground, and wait. Don’t run or shout.",
          "Any bite, scratch or lick on broken skin: wash with soap and running water for 15 minutes and go to a doctor the same day.",
          "A problem with dogs in your street is for your city or town office. We can’t send anyone.",
        ],
      },
    ],
  },
  {
    id: "joining-in",
    title: "Other ways to join in",
    sections: [
      {
        id: "events",
        title: "Joining an event",
        route: "/events",
        steps: [
          "Open [[nav.links.events]] and choose one.",
          "Check the date, the place and who it is for.",
          "Sign in and press [[events.register]].",
        ],
        notes: [
          "If it is full, you may be put on a waiting list. The page says so.",
          "Can’t come? Open [[workspace.links.events]] and press [[events.cancelRegistration]], so someone else can have your place.",
          "A child’s place must be booked by their parent or guardian.",
          "If nothing is listed, no event is planned yet.",
        ],
      },
      {
        id: "volunteer",
        title: "Volunteering",
        route: "/dashboard/volunteer",
        steps: [
          "Sign in and open [[workspace.links.volunteer]].",
          "Choose how you would like to help and when you are free.",
          "Read the two declarations and tick them.",
          "Press [[volunteer.form.submit]].",
        ],
        notes: [
          "You must be at least 14. If you are 14 to 17, your parent or guardian approves it first.",
          "We check everyone who will work near children.",
          "The work is about schools, writing, technology and running competitions. To work with animals directly, ask a group near you: see [[nav.links.ngos]].",
        ],
        needs: ["volunteering"],
        closed:
          "We are not taking volunteers just now. If you want to help animals directly, look for a group near you on [[nav.links.ngos]] and ask them. You can also tell us your city and how you’d like to help.",
      },
      {
        id: "community",
        title: "The FOA community and ambassadors",
        route: "/dashboard/community",
        notes: [
          "To join, sign in, open [[workspace.links.community]] and press [[community.join]]. Your profile is private. There are no public profiles, chats or followers.",
          "Badges show what you have done, such as taking part in a competition. There are no points or rankings.",
          "Adult members can apply to be an ambassador under [[workspace.links.ambassadors]]. The page shows whether you can apply yet.",
        ],
      },
      {
        id: "clubs",
        title: "Starting an animal club at school or college",
        route: "/clubs/apply",
        steps: [
          "Sign in and open [[workspace.links.clubs]].",
          "Press [[clubs.apply]].",
          "Choose your school or college and give the club a name. Don’t use a person’s name.",
          "Press [[clubs.submit]]. Our team reads it before the club starts.",
        ],
        notes: ["Your school or college must be registered and checked first."],
        needs: ["clubs"],
        closed:
          "Clubs are not open yet. A teacher can still use the free class pack, and any group can work through the awareness page together.",
      },
      {
        id: "auctions",
        title: "Buying artwork in an auction",
        route: "/auctions",
        intro: [
          "Sometimes original artwork is sold to support animal welfare. The artist, and a parent if the artist is a child, must agree first.",
        ],
        steps: [
          "Open [[nav.links.auctions]] and choose a piece.",
          "Sign in, type your amount in rupees and tick the box.",
          "Press [[auctions.bidding.submit]].",
        ],
        notes: [
          "You must be 18 or over. If you win, you must pay what you bid.",
          "A bid near the end may give everyone a little more time.",
          "Your bids and what you have won are under [[workspace.links.auctions]].",
        ],
        needs: ["auctions"],
        closed:
          "There is no auction just now. You can see children’s work any time in the [[nav.links.gallery]].",
      },
    ],
  },
  {
    id: "money",
    title: "Money",
    sections: [
      {
        id: "donate",
        title: "Giving money",
        route: "/donate",
        steps: [
          "Open [[nav.links.donate]] and read what a gift pays for.",
          "Choose or type an amount in rupees, and fill in your name and email address.",
          "Tick the boxes that are true for you.",
          "Press [[donate.form.submit]] and finish on the Razorpay payment page.",
        ],
        notes: [
          "You must be 18 or over, and give your own money from an account in India. We can’t take money from outside India.",
          "We can’t promise a tax deduction. If that changes, the donate page will say so and show the number.",
          "We don’t rescue or treat animals, so your gift pays for competitions, schools and awareness, not for one animal’s care.",
          "You never have to give anything to use this website.",
        ],
        needs: ["donations"],
        closed:
          "We are not taking donations yet, so please don’t send money to anyone who says it is for us. To help animals today, find a group near you on [[nav.links.ngos]] and ask what they need. Food, a lift to the vet or an hour of your time all count.",
      },
      {
        id: "monthly-donation",
        title: "Giving every month, and stopping",
        route: "/dashboard/donations",
        steps: [
          "Sign in and open [[workspace.links.donations]].",
          "Press [[donorDashboard.start]] and choose a monthly amount.",
          "Follow the steps on the payment page to allow it.",
        ],
        notes: [
          "To stop, open the same page, choose the donation and press [[donorDashboard.cancel]]. You can stop at any time.",
          "Stopping ends future payments. It doesn’t return money you already gave.",
        ],
        needs: ["monthlyDonations"],
        closed:
          "New monthly donations are not open just now. If you already give monthly, you can still see it and stop it under [[workspace.links.donations]].",
      },
      {
        id: "receipts",
        title: "Donation receipts",
        route: "/receipts/request",
        intro: [
          "After a donation we email you a link to your receipt. It works for 7 days, so print it or save it.",
        ],
        steps: [
          "If the link has stopped working, open [[nav.links.receiptRequest]].",
          "Type your email address and your receipt number.",
          "Press [[receipts.request.submit]].",
        ],
        notes: [
          "The receipt number is on the receipt, and on the page you see after you pay.",
          "Don’t have the number? Write to us from the same email address, with the date and amount.",
          "A receipt for a competition fee is somewhere else. If you paid for yourself or your own child, open [[workspace.links.participation]] and press [[participant.dashboard.viewReceipt]].",
          "If your school paid, open your student list, then the fees page, and press [[payments.pay.lastPaid]].",
        ],
      },
      {
        id: "fees-refunds",
        title: "Fees and refunds",
        route: "/refunds",
        notes: [
          "Our pilot competitions are free, so there is nothing to refund. The competition’s page always shows the fee. See [[nav.links.pricing]].",
          "Paid by mistake, or paid twice? Write to us with your name, the date, the amount, and your registration or receipt number. We will look at it. Read [[nav.links.refunds]] for the rules.",
          "We never ask for your card number, PIN or bank password. If someone does, it isn’t us.",
        ],
      },
      {
        id: "our-accounts",
        title: "Where the money goes",
        route: "/transparency",
        notes: [
          "[[nav.links.transparency]] shows what we received and spent, once a month has been checked and closed. If it is empty, no month has been published yet.",
          "[[nav.links.impact]] shows how many schools and children took part, and how we count them.",
        ],
      },
    ],
  },
  {
    id: "safety",
    title: "Safety and privacy",
    sections: [
      {
        id: "worried-about-child",
        title: "If you are worried about a child",
        route: "/safeguarding",
        intro: [
          "If a child is in danger now, call 112. You can also call Childline on 1098 at any time, for free. Please call first, and tell us after.",
        ],
        notes: [
          "If you are a child: you are not in trouble, and it is not your fault. Tell a grown-up you trust, or call 1098 yourself.",
          "For something that happened online, call 1930 or use cybercrime.gov.in.",
          "Never send us pictures or videos of a child being hurt. Report them at cybercrime.gov.in.",
          "To tell us about a person or thing connected with FOA, open [[nav.links.safeguardingReport]]. When the form there is open, you don’t need an account and don’t have to give your name. When it is closed, the page shows who to call.",
          "Don’t ask the child lots of questions, and don’t face the person yourself. Write down what you saw or heard.",
        ],
      },
      {
        id: "childrens-privacy",
        title: "What we show about a child",
        route: "/privacy",
        notes: [
          "In public we show at most a first name and initial, an age group and a state. We show the school or city only if the parent agreed to that too.",
          "Nothing is shown unless the parent or guardian agreed.",
          "We don’t sell details about anyone, and we don’t show adverts or track children.",
          "People on this site can’t message, follow or comment on each other.",
          "[[nav.links.privacy]] explains it all. It starts with a short version.",
        ],
      },
      {
        id: "your-data",
        title: "Seeing, correcting or deleting your details",
        route: "/dashboard/privacy/new",
        steps: [
          "Sign in and open [[workspace.links.privacyRequests]].",
          "Press [[privacyRequests.list.new]].",
          "Choose [[privacyRequests.types.access]], [[privacyRequests.types.correction]] or [[privacyRequests.types.erasure]].",
          "Say whose details they are, and press [[privacyRequests.new.submit]].",
        ],
        notes: [
          "This is also how to close your account: ask us to erase your data.",
          "The page shows the day our answer is due. Look there for news.",
          "The law makes us keep some records for a while, such as payments. We tell you which.",
          "If you are under 18, your parent or guardian asks for you to be deleted.",
          "No account? Write to us instead. We will check who you are first.",
        ],
      },
    ],
  },
];

/** Every section, in order: what the helper reads. */
export const HELP_GUIDE: readonly HelpSection[] = HELP_GROUPS.flatMap(
  ({ sections }) => sections
);
