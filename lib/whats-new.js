'use strict';

const { todayIn } = require('./dates');

// "Ce e nou": the releases people can read about in the menu ("Mai mult → Ce e nou",
// public/whats-new.js); nothing opens by itself. Newest first. Keep each list short: what a person
// notices, not how it is built. Add an entry on top with every deploy worth telling.
//
// date: the real day it reaches production, in Europe/Oslo (`TZ=Europe/Oslo date +%F`), never the
// day of the entry below plus one; several entries may share a day. The page works out the weekday.
// id: only a name, unique and never changed once published (devices may remember it); for a new
// entry `<date>-<short-name>`. The old ids look like days but ran ahead of the calendar: never
// show them as dates and never sort by them, the order is the place in this list.
//
// Every item says whom it is for (`for`), so each person sees only what is new for their
// role: 'all', or a list of rights (lib/roles.js PERMS: library, events, media, live, screens,
// schedule, guides) and/or pages (users.role: owner, presenter, leader, operator, member); one match is
// enough. A release with nothing for a person is left out for them.

const RELEASES = [
  {
    id: '2027-01-02-event-log',
    date: '2027-01-02',
    title: { ro: 'Registru: cine ce a făcut la eveniment', en: 'Register: who did what at the event' },
    items: [
      {
        for: ['owner'],
        ro: 'Pe pagina evenimentului, în „⋯”, apasă „Registru”: vezi cine a început programul și cine a schimbat cântările, proiectorul sau echipa. Îl vezi doar tu și se șterge singur la 30 de zile după eveniment.',
        en: 'On the event page, under “⋯”, press “Register”: you see who started the programme and who changed the songs, the projector or the team. Only you see it, and it deletes itself 30 days after the event.',
      },
    ],
  },
  {
    id: '2027-01-02-new-song-words',
    date: '2027-01-02',
    title: { ro: 'Cântarea nouă se vede imediat pe telefon', en: 'The new song shows on the phone at once' },
    items: [
      {
        for: 'all',
        ro: 'Când urmărești proiectorul și se trece la altă cântare, vezi versurile ei de la început. Înainte putea să apară „Sfârșitul cântării” până era aleasă strofa.',
        en: 'When you follow the projector and it moves to another song, you see its words right away. Before, “End of the song” could show until a verse was picked.',
      },
    ],
  },
  {
    id: '2027-01-02-photo-lyrics',
    date: '2027-01-02',
    title: { ro: 'Vezi versurile înainte să pui cântările din poză', en: 'See the lyrics before adding the songs from a photo' },
    items: [
      {
        for: ['events'],
        ro: 'În lista citită din poză, apasă „Versuri” la o cântare ca să vezi dacă e cea bună. „Înapoi la listă” te duce unde erai, cu ce ai ales.',
        en: 'In the list read from the photo, press “Lyrics” on a song to see if it is the right one. “Back to the list” returns you to where you were, with your choices kept.',
      },
    ],
  },
  {
    id: '2027-01-02-event-direct',
    date: '2027-01-02',
    title: { ro: 'Programul se schimbă direct pe pagina evenimentului', en: 'The programme changes right on the event page' },
    items: [
      {
        for: ['events'],
        ro: 'Nu mai există „Pregătește”: cât timp evenimentul nu a început, adaugi, muți și scoți cântări chiar pe pagina lui, apoi „Salvează”. După ce începe, îl schimbi din „⋯”, „Editează programul”.',
        en: '“Prepare” is gone: until the event starts you add, move and remove songs right on its page, then “Save”. Once it has started, change it from “⋯”, “Edit the programme”.',
      },
      {
        for: ['events'],
        ro: 'Ai lista de cântări pe hârtie? Apasă „Încarcă poza cu cântări” sub program: aplicația pune cântările în program sau trimite poza operatorului.',
        en: 'The song list is on paper? Press “Upload the photo of the songs” under the programme: the app puts the songs in, or sends the photo to the operator.',
      },
      {
        for: 'all',
        ro: 'Oricine din echipă poate trimite operatorului o poză cu lista de cântări, de pe pagina evenimentului, sub program.',
        en: 'Anyone in the team can send the operator a photo of the song list, from the event’s page, under the programme.',
      },
      {
        for: ['screens'],
        ro: 'Pozele cu lista de cântări trimise de echipă apar pe pagina evenimentului și la consolă; primești și o notificare. Când ai terminat cu una, apasă „Gata”.',
        en: 'Photos of the song list sent by the team show on the event page and on the console, with a notification. When you are finished with one, press “Done”.',
      },
    ],
  },
  {
    id: '2027-01-02-simpler-roles',
    date: '2027-01-02',
    title: { ro: 'Roluri mai simple', en: 'Simpler roles' },
    items: [
      {
        for: ['owner'],
        ro: 'Sunt patru roluri: Owner, Lider, Operator și Membru. Liderul și Operatorul fac exact ce bifezi la fiecare: cântări și programe, live, proiector, echipa, Școala duminicală. Se pun o singură dată, în contul bisericii, pentru toate aplicațiile. Până pui acolo rolul cuiva, rămâne cel de acum, cu aceleași drepturi.',
        en: 'There are four roles: Owner, Leader, Operator and Member. A leader and an operator do exactly what you tick for each: songs and programmes, live, projector, team, Sunday school. They are set once, in the church account, for all the apps. Until you set someone’s role there, they keep today’s, with the same rights.',
      },
      {
        for: ['live'],
        ro: 'Fără bifa „Proiector”, folosești proiectorul doar cât cineva îți dă controlul.',
        en: 'Without the “Projector” tick, you use the projector only while someone gives you control.',
      },
      {
        for: ['live'],
        ro: 'În „Profilul meu” alegi pe ce pagină se deschide un eveniment.',
        en: 'In “My profile” you choose the page an event opens on.',
      },
      {
        for: 'all',
        ro: 'Motivul pentru care lipsești îl văd doar Ownerul și cei care fac programarea echipei. Ceilalți văd doar zilele.',
        en: 'Why you are away is seen only by the Owner and those who schedule the team. The others see only the days.',
      },
    ],
  },
  {
    id: '2027-01-21',
    date: '2027-01-02',
    title: { ro: 'Face ID, într-un singur loc', en: 'Face ID, in one place' },
    items: [
      {
        for: 'all',
        ro: 'Întrebarea despre Face ID sau amprentă nu mai apare pe Acasă: de când intri cu contul bisericii, Face ID se adaugă acolo. O cheie veche se poate șterge din „Profilul meu”.',
        en: 'The question about Face ID or a fingerprint is gone from Home: now that you sign in with the church account, Face ID is added there. An old key can be removed in “My profile”.',
      },
    ],
  },
  {
    id: '2027-01-20',
    date: '2027-01-02',
    title: { ro: 'Evenimente, Echipa și Mai mult, mai aerisite', en: 'Events, Team and More, with more room' },
    items: [
      {
        for: 'all',
        ro: 'La Evenimente, cel care urmează stă pe un card, apoi vin celelalte; cele trecute sunt alături, la „Trecute”.',
        en: 'In Events, the next one stands on a card, then come the others; the past ones are beside them, under “Past”.',
      },
      {
        for: ['owner'],
        ro: 'La Echipa, atinge un om ca să îi vezi datele; acolo sunt și „Editează”, „Resetează parola” și celelalte. Pozițiile, rolurile și absențele sunt sub „Administrează”.',
        en: 'In Team, tap a person to see their details; “Edit”, “Reset password” and the rest are there too. Positions, roles and absences are under “Manage”.',
      },
      {
        for: 'all',
        ro: 'În „Mai mult”, tema și nuanța stau împreună la „Aspect”: atinge rândul ca să le schimbi.',
        en: 'In “More”, the theme and the shade are together in “Appearance”: tap the row to change them.',
      },
    ],
  },
  {
    id: '2027-01-19',
    date: '2027-01-02',
    title: { ro: 'Acasă și Biblioteca, mai aerisite', en: 'Home and Library, with more room' },
    items: [
      {
        for: 'all',
        ro: 'Acasă începe cu trei dale: echipa, zilele care urmează (un punct arată zilele cu eveniment) și cântările. Sub ele, slujba care urmează stă pe un card, iar clopoțelul de sus duce la notificări. Echipa e pe un singur rând: atinge-l ca să vezi numele.',
        en: 'Home starts with three tiles: the team, the next days (a dot marks a day with an event) and the songs. Under them the next service stands on a card, and the bell at the top opens the notifications. The team is one row: tap it to see the names.',
      },
      {
        for: 'all',
        ro: 'Pe telefon, în Bibliotecă, „Școala duminicală”, „Fără ton”, tema și ordinea sunt în „Filtre”, iconița din câmpul de căutare.',
        en: 'On the phone, in the Library, “Sunday school”, “No key”, the theme and the order are in “Filters”, the icon in the search field.',
      },
      {
        for: ['library', 'events', 'live'],
        ro: 'Pe telefon, „Caută și pe resurse” apare după ce scrii ceva în căutare.',
        en: 'On the phone, “Also search resurse” shows once you type something in the search.',
      },
      {
        for: ['library'],
        ro: 'Pe telefon, butonul rotund cu plus adaugă o cântare nouă, iar temele unei cântări se schimbă din pagina ei („⋯”).',
        en: 'On the phone the round plus button adds a new song, and a song’s themes are changed on its own page (“⋯”).',
      },
    ],
  },
  {
    id: '2027-01-18',
    date: '2027-01-02',
    title: { ro: 'Noutățile, doar când le cauți', en: 'The news, only when you look for it' },
    items: [
      {
        for: 'all',
        ro: 'Fereastra „Ce e nou” nu se mai deschide singură. Noutățile le găsești oricând în „Mai mult” → „Ce e nou”.',
        en: 'The “What’s new” window no longer opens by itself. You find the news any time in “More” → “What’s new”.',
      },
    ],
  },
  {
    id: '2027-01-17',
    date: '2027-01-01',
    title: { ro: 'Gama, deasupra versurilor', en: 'The key, above the lyrics' },
    items: [
      {
        for: ['live', 'screens'],
        ro: 'Pe proiector, gama stă chiar deasupra primului rând, nu lângă el: marginea rămâne liberă.',
        en: 'On the projector the key stands right above the first line, not beside it: the margin stays free.',
      },
      {
        for: ['screens'],
        ro: 'În consola operatorului, lista „Program” are scrisul mai mic și rânduri mai scunde: vezi mai multe cântări deodată.',
        en: 'In the operator console the “Program” list has smaller text and lower rows: you see more songs at once.',
      },
    ],
  },
  {
    id: '2027-01-16',
    date: '2027-01-01',
    title: { ro: 'Iconiță nouă: BPMS worship', en: 'New icon: BPMS worship' },
    items: [
      {
        for: 'all',
        ro: 'Aplicația are iconița „BPMS worship”, pe negru. Pe iPhone, dacă vezi încă nota muzicală, șterge iconița de pe ecran și adaug-o din nou.',
        en: 'The app has the “BPMS worship” icon, on black. On iPhone, if you still see the music note, remove the icon from the home screen and add it again.',
      },
    ],
  },
  {
    id: '2027-01-15',
    date: '2027-01-01',
    title: { ro: 'Împarte o strofă în timpul live-ului', en: 'Split a verse during the live event' },
    items: [
      {
        for: ['events', 'library'],
        ro: 'În „Versuri”, fiecare strofă are „Împarte în două”: apeși pe rândul cu care începe partea a doua și salvezi pentru eveniment sau în bibliotecă. Proiectorul rămâne la locul lui, iar ordinea cântării cuprinde ambele părți.',
        en: 'In “Lyrics”, every verse has “Split in two”: tap the line the second part starts with and save it for the event or in the library. The projector keeps its place and the song order includes both parts.',
      },
      {
        for: ['events'],
        ro: 'Poți edita versurile oricărei cântări din listă, nu doar ale celei de pe ecran: „Aranjează”, apoi „Editează versurile”.',
        en: 'You can edit the lyrics of any song in the list, not only the one on screen: “Arrange”, then “Edit the lyrics”.',
      },
    ],
  },
  {
    id: '2027-01-14',
    date: '2027-01-01',
    title: { ro: 'Cântările, în bara de sus', en: 'The songs, in the top bar' },
    items: [
      {
        for: ['live', 'screens'],
        ro: 'În timpul programului, bara de sus arată și titlul fiecărei cântări, lângă ton. Apeși pe o cântare și mergi direct la ea. Pe telefon tragi bara în lateral ca să le vezi pe toate.',
        en: 'During the programme the top bar also shows each song’s title, next to its key. Tap a song to go straight to it. On a phone, swipe the bar sideways to see them all.',
      },
    ],
  },
  {
    id: '2027-01-12',
    date: '2027-01-01',
    title: { ro: 'Intri din prima cu contul bisericii', en: 'Signing in with the church account works the first time' },
    items: [
      {
        for: 'all',
        ro: 'Intrarea cu contul bisericii merge din prima. În aplicația de pe ecranul principal al iPhone-ului sau iPad-ului închizi fereastra după ce ai intrat, iar aplicația continuă singură.',
        en: 'Signing in with the church account works the first time. In the app on the home screen of an iPhone or iPad, close the window once you have signed in; the app goes on by itself.',
      },
    ],
  },
  {
    id: '2027-01-11',
    date: '2027-01-01',
    title: { ro: 'Lista de cântări, dintr-o poză', en: 'The song list, from a photo' },
    items: [
      {
        for: ['events'],
        ro: 'Ai cântările scrise pe hârtie? În programul evenimentului apasă „Din poză” și fotografiază lista. Aplicația le caută în bibliotecă și le pune în ordine, în tonul scris. Tu verifici și salvezi.',
        en: 'Have the songs written on paper? In the event’s running order press “From photo” and take a picture of the list. The app finds them in the library and puts them in order, in the key written. You check and save.',
      },
    ],
  },
  {
    id: '2027-01-09',
    date: '2027-01-01',
    title: { ro: 'Mai puține butoane lângă proiector', en: 'Fewer buttons next to the projector' },
    items: [
      {
        for: ['screens'],
        ro: 'Ecranele, fundalul, ceasul, gama, video-ul și traducerea stau acum sub „⋯”, lângă „Proiector”. În timpul serviciului vezi doar imaginea și Cântare / Logo / Ecran negru.',
        en: 'The screens, background, clock, key, video and translation are now under “⋯”, next to “Projector”. During the service you see only the picture and Song / Logo / Black screen.',
      },
      {
        for: ['screens'],
        ro: 'Când pregătești un video, sub proiector apare o bară cu „Pornește”. Fișierele de pe stick USB nu se mai pot alege; pune video-ul în Media.',
        en: 'When you prepare a video, a bar with “Play” appears under the projector. Files from a USB stick can no longer be chosen; add the video in Media.',
      },
    ],
  },
  {
    id: '2027-01-08',
    date: '2027-01-01',
    title: { ro: 'Același ecran de proiector, de fiecare dată', en: 'The same projector screen every time' },
    items: [
      {
        for: ['screens'],
        ro: '„Deschide ecranul proiectorului” deschide mereu un ecran pe care îl ai deja, nu mai face altul nou. Îl alegi în „Ecrane proiector”, la „De pe consola operatorului”.',
        en: '“Open the projector screen” always opens a screen you already have and no longer makes a new one. Choose it in “Projector screens”, under “From the operator console”.',
      },
      {
        for: ['screens'],
        ro: 'Poți instala un ecran ca aplicație pe calculatorul proiectorului. Pașii sunt în „Ecrane proiector” → „Linkul ecranului”.',
        en: 'You can install a screen as an app on the projector PC. The steps are in “Projector screens” → “Screen link”.',
      },
    ],
  },
  {
    id: '2027-01-07',
    date: '2027-01-01',
    title: { ro: 'Traducerea de pe proiector, mai ușor de urmărit', en: 'The translation on the projector is easier to follow' },
    items: [
      {
        for: 'all',
        ro: 'Traducerea predicii curge acum lin pe proiector, de sus în jos, cu aceeași mărime a literelor. Cuvintele nu mai sar în timp ce citești.',
        en: 'The translated speech now flows smoothly on the projector, from the top down, at one size. The words no longer jump while you read.',
      },
    ],
  },
  {
    id: '2027-01-06',
    date: '2026-12-31',
    title: { ro: 'Nuanța „Neagră” este negrul vechi', en: 'The “Black” shade is the old black' },
    items: [
      {
        for: 'all',
        ro: '„Neagră” arată acum ca aplicația de la început: negru închis cu galben aprins. O alegi în „Mai mult” → Preferințe → „Nuanță”.',
        en: '“Black” now has the colours the app started with: deep black with a bright yellow. Choose it in “More” → Preferences → “Shade”.',
      },
    ],
  },
  {
    id: '2027-01-05',
    date: '2026-12-31',
    title: { ro: 'Bleumarin cu auriu cald, ca pagina de traducere', en: 'Navy with a warm gold, like the translation page' },
    items: [
      {
        for: 'all',
        ro: 'Aplicația are acum culorile paginii de traducere: bleumarin închis, cu auriu cald. Preferi negrul de dinainte? Alege „Neagră” în „Mai mult” → Preferințe → „Nuanță”. Tot acolo e și „Caldă”.',
        en: 'The app now has the colours of the translation page: dark navy with a warm gold. Prefer the black from before? Choose “Black” in “More” → Preferences → “Shade”. “Warm” is there too.',
      },
    ],
  },
  {
    id: '2027-01-04',
    date: '2026-12-31',
    title: { ro: 'Participanții văd următorul program', en: 'Participants see the next programme' },
    items: [
      {
        for: ['owner'],
        ro: 'Setări → Avansat → Sanctuary Voice: pornește „Arată participanților următorul program” și pagina participanților arată numele, data și ora următorului eveniment, în limba fiecăruia. Se schimbă singură când schimbi evenimentul.',
        en: 'Settings → Advanced → Sanctuary Voice: turn on “Show participants the next programme” and the participants’ page shows the name, date and time of the next event, the date in each person’s language. It changes by itself when you change the event.',
      },
    ],
  },
  {
    id: '2027-01-03',
    date: '2026-12-31',
    title: { ro: 'Contul se poate activa oricând, cu un cod pe email', en: 'An account can be activated at any time, with an email code' },
    items: [
      {
        for: ['owner'],
        ro: 'Cine nu și-a activat contul din invitație poate intra oricând: „Intră cu contul bisericii”, scrie emailul la care a primit invitația și primește un cod. Pagina de intrare spune acum asta.',
        en: 'Whoever did not activate their account from the invitation can come in at any time: “Sign in with your church account”, write the email that got the invitation and get a code. The sign-in page now says so.',
      },
    ],
  },
  {
    id: '2027-01-02',
    date: '2026-12-30',
    title: { ro: 'Ecranele rearanjate: conținutul e primul', en: 'The screens rearranged: the content comes first' },
    items: [
      {
        for: 'all',
        ro: 'Când deschizi un eveniment, cântările încep imediat sub titlu. Sala, predica, curățenia și celelalte note sunt la „Despre eveniment”: în dreapta pe calculator, sub program pe telefon. La „Pregătește” și în timpul programului le deschizi din butonul „i” de lângă numele evenimentului.',
        en: 'When you open an event, the songs start right under the title. The room, the sermon, the cleaning and the other notes are in “About the event”: on the right on a computer, under the programme on a phone. In “Prepare” and during the programme you open them from the “i” button next to the event’s name.',
      },
      {
        for: 'all',
        ro: 'Când atingi o cântare din program, vezi direct versurile. Gama și ordinea strofelor apar deasupra lor doar când au fost schimbate pentru evenimentul acesta.',
        en: 'Tap a song in the programme and you see its lyrics right away. The key and the section order show above them only when they were changed for this event.',
      },
      {
        for: ['events'],
        ro: 'La „Pregătește”, „Detalii” (nume, dată, oră, note) și „Șterge evenimentul” sunt acum sub „⋯”, și pe calculator.',
        en: 'In “Prepare”, “Details” (name, date, time, notes) and “Delete the event” are now under “⋯”, on a computer too.',
      },
      {
        for: 'all',
        ro: 'Acasă arată cântările evenimentului de la început. „Program ⌄” le ascunde, iar telefonul ține minte alegerea. În „Evenimente”, fiecare rând are doar numele, ora și câte elemente are.',
        en: 'Home shows the event’s songs from the start. “Program ⌄” folds them, and the device remembers it. In “Events”, each row has only the name, the time and how many items it has.',
      },
      {
        for: ['live', 'screens'],
        ro: 'La „Live” și în consola proiectorului, tot ce ține de eveniment stă pe un rând sus, ca programul și versurile să aibă loc. Pe telefon, cine are proiectorul, „Deschide ecranul proiectorului” și „Încheie evenimentul” sunt mai jos, sub program.',
        en: 'On “Live” and on the projector console, everything about the event is on one row at the top, so the programme and the lyrics have room. On a phone, who has the projector, “Open the projector screen” and “End the event” are further down, under the programme.',
      },
      {
        for: ['library'],
        ro: 'În Bibliotecă, titlul, căutarea și filtrele ocupă mai puțin loc, iar temele unei cântări se deschid din creionul de lângă ea.',
        en: 'In the Library, the title, the search and the filters take less room, and a song’s themes open from the pencil next to it.',
      },
      {
        for: ['media'],
        ro: 'Media se deschide cu lista de fișiere. Încărcarea este sub „Adaugă”.',
        en: 'Media opens with the list of files. Uploading is under “Add”.',
      },
      {
        for: ['owner'],
        ro: 'În Setări, explicațiile s-au mutat sub butonul „i” de lângă fiecare titlu.',
        en: 'In Settings, the explanations moved under the “i” next to each heading.',
      },
      {
        for: ['screens'],
        ro: 'Pe pagina evenimentului, „Retrage din live” este acum sub „⋯”.',
        en: 'On the event page, “Withdraw from live” is now under “⋯”.',
      },
    ],
  },
  {
    id: '2027-01-01',
    date: '2026-12-30',
    title: { ro: 'Înapoi la negru, mai deschis, cu un galben mai stins', en: 'Back to black, lighter, with a calmer yellow' },
    items: [
      {
        for: 'all',
        ro: 'Aplicația e din nou pe negru, dar mai deschis decât înainte, iar galbenul e mai stins. Pe luminos, fundalul e aproape alb, cu butoane negre.',
        en: 'The app is black again, but lighter than before, and the yellow is calmer. In the light theme the background is near white, with black buttons.',
      },
      {
        for: 'all',
        ro: 'Vrei culori mai calde? În „Mai mult” → Preferințe, la „Nuanță”, alege „Caldă”: un negru spre maro și un galben ca mierea. Se schimbă doar la tine.',
        en: 'Want warmer colours? In “More” → Preferences, under “Shade”, choose “Warm”: a black towards brown and a honey yellow. It changes only for you.',
      },
      {
        for: ['owner'],
        ro: 'În Setări, la tema bisericii, alegi și nuanța pentru cei care nu și-au ales una.',
        en: 'In Settings, by the church theme, you also choose the shade for people who have not picked their own.',
      },
    ],
  },
  {
    id: '2026-12-31',
    date: '2026-12-29',
    title: { ro: 'Culori noi: albastru și auriu în loc de verde', en: 'New colours: blue and gold instead of green' },
    items: [
      {
        for: 'all',
        ro: 'Aplicația e acum pe albastru, luminos sau întunecat. Gamele din liste sunt pe un fond liniștit; auriul arată cântarea deschisă și ce e acum.',
        en: 'The app is now blue, in light and in dark. The keys in lists sit on a quiet background; gold shows the open song and what is on now.',
      },
    ],
  },
  {
    id: '2026-12-30',
    date: '2026-12-29',
    title: { ro: 'Aplicația arată altfel: gama stă în fața fiecărei cântări', en: 'A new look: the key stands in front of every song' },
    items: [
      {
        for: 'all',
        ro: 'Aspect nou pe toate paginile: litere mai ușor de citit de la distanță, liste fără chenare, iar galbenul arată doar gama și ce e acum. Merge și pe luminos, și pe întunecat: alegi din „Mai mult” → Preferințe.',
        en: 'A new look on every page: letters that are easier to read from a distance, lists without boxes, and yellow only for the key and for what is on now. It works in light and dark: choose in “More” → Preferences.',
      },
      {
        for: 'all',
        ro: 'Gama în care se începe stă mare, în fața titlului, peste tot: pe Acasă, în bibliotecă, în program și în live. Acordurile de deasupra versurilor nu se mai văd; rămân salvate.',
        en: 'The key a song starts in stands large in front of its title everywhere: on Home, in the library, in the programme and live. The chords above the lyrics no longer show; they stay saved.',
      },
      {
        for: 'all',
        ro: 'Pagina cântării începe direct cu versurile. Tipărirea, tematica, ordinea strofelor și negativul de adăugat sunt sub „⋯”.',
        en: 'The song page starts right with the lyrics. Printing, themes, the section order and adding a backing track are under “⋯”.',
      },
      {
        for: ['live', 'screens', 'owner'],
        ro: 'În live, sus, o bandă arată tot programul cu gamele și unde ați ajuns. Pe telefon, versurile vin imediat sub titlu; controlul proiectorului și „Încheie evenimentul” sunt mai jos pe pagină.',
        en: 'In live, a strip at the top shows the whole programme with its keys and where you are. On a phone the lyrics come right under the title; the projector control and “End the event” are further down the page.',
      },
      {
        for: 'all',
        ro: 'Pe Acasă, răspunsurile echipei sunt scrise pe rânduri: „Vin: …”, „Poate: …”, „Nu pot: …”, „Fără răspuns: …”.',
        en: 'On Home, the team’s answers are written in lines: “I’m in: …”, “Maybe: …”, “I can’t: …”, “No answer: …”.',
      },
      {
        for: 'all',
        ro: '„Urmărește live”: când tragi versurile într-o parte, ele continuă cu viteza degetului și le poți opri din mers. Panoul „Aa” se închide și trăgându-l în jos.',
        en: '“Follow live”: when you swipe the lyrics aside they carry on at your finger’s speed, and you can stop them on the way. The “Aa” panel also closes when you pull it down.',
      },
    ],
  },
  {
    id: '2026-12-29',
    date: '2026-12-29',
    title: { ro: '„Urmărește live” cu versuri mari; butoanele răspund la atingere', en: '“Follow live” with large lyrics; buttons answer your touch' },
    items: [
      {
        for: 'all',
        ro: '„Urmărește live”: versurile sunt mari și încep sus, cu tonul cântării lângă titlu și fără acorduri. Setările paginii sunt toate sub „Aa”: versuri mari, toată cântarea, mărimea textului, pe cine urmărești și cum. Când tragi cu degetul spre stânga sau dreapta, versurile merg cu el.',
        en: '“Follow live”: the lyrics are large and start at the top, with the song’s key beside the title and no chords. All the page’s settings are under “Aa”: big lyrics, the whole song, the text size, whom you follow and how. When you swipe left or right, the lyrics move with your finger.',
      },
      {
        for: 'all',
        ro: 'Butoanele se estompează cât timp le apeși, așa că vezi imediat că atingerea a fost simțită.',
        en: 'Buttons dim while you press them, so you see at once that your touch was felt.',
      },
      {
        for: 'all',
        ro: 'Pe telefon, panoul „Mai mult” se închide și cu o mișcare scurtă și rapidă în jos și alunecă până la capăt, în loc să se oprească și să dispară brusc.',
        en: 'On a phone, the “More” panel also closes with a short, quick swipe down, and slides all the way out instead of stopping and vanishing.',
      },
      {
        for: ['owner', 'presenter', 'leader', 'operator', 'member'],
        ro: 'Când apeși pe tematica unei cântări, Biblioteca arată mereu doar cântările cu acea tematică, și pe o conexiune lentă.',
        en: 'When you tap a song’s theme, the Library always shows only the songs with that theme, also on a slow connection.',
      },
    ],
  },
  {
    id: '2026-12-22',
    date: '2026-12-18',
    title: { ro: 'Starea traducerii live, pe scurt', en: 'The live translation at a glance' },
    items: [
      {
        for: ['screens'],
        ro: 'În „Traducere live” de pe ecranul operatorului vezi acum „Stare live”: microfonul (trimite sau nu, e mut), conexiunea la LiveKit, fiecare limbă tradusă (merge, se reconectează sau eroare, cu motivul în cuvinte), câți ascultă, cântarea de pe ecran și, la o biserică demo, minutele de azi. Verde, galben sau roșu, mereu și în cuvinte. „Detalii” arată cifrele și ultimele 30 de evenimente, pe care le copiezi cu „Copiază”.',
        en: 'In “Live translation” on the operator console you now see “Live status”: the microphone (sending or not, muted), the connection to LiveKit, each language translated (running, reconnecting or error, with the reason in words), how many listen, the song on screen and, for a demo church, today’s minutes. Green, amber or red, always in words too. “Details” shows the figures and the last 30 events, which you copy with “Copy”.',
      },
    ],
  },
  {
    id: '2026-12-21',
    date: '2026-12-17',
    title: { ro: 'Traducerea live din ecranul operatorului', en: 'Live translation from the operator console' },
    items: [
      {
        for: ['screens'],
        ro: 'Dacă ești Operator sau Proprietar în Sanctuary Voice (aceeași biserică, intrat cu contul bisericii), ecranul operatorului are sus „Traducere live”: pornești și oprești traducerea, alegi microfonul și îi vezi nivelul, vezi limbile ascultate, câți ascultă și codul QR, fără să deschizi Sanctuary Voice. Traducerea se oprește doar când apeși Oprește sau când ieși din live; atunci te întreabă „Oprești și traducerea?”. Trebuie ca biserica să fie împerecheată cu Sanctuary Voice.',
        en: 'If you are an Operator or Owner in Sanctuary Voice (same church, signed in with the church account), the operator console has “Live translation” at the top: you start and stop the translation, pick the microphone and see its level, see the languages heard, how many listen and the QR code, without opening Sanctuary Voice. The translation stops only when you press Stop or when you leave live; then it asks “Stop the translation too?”. The church must be paired with Sanctuary Voice.',
      },
    ],
  },
  {
    id: '2026-12-20',
    date: '2026-12-17',
    title: { ro: 'Biserici demo', en: 'Demo churches' },
    items: [
      {
        for: ['owner'],
        ro: 'O biserică de probă (demo), făcută în contul bisericii (cont.sanctuaryvoice.com), apare aici singură la prima intrare a cuiva din ea, iar administratorul ei de acolo devine proprietarul ei aici. Sus pe fiecare pagină scrie „Demo până la <data>”; după acea zi nimeni din biserică nu mai intră („Demo încheiat”). Nu se șterge nimic. Bisericile care nu sunt demo merg ca înainte.',
        en: 'A trial (demo) church made in the church account (cont.sanctuaryvoice.com) appears here by itself at the first sign-in of someone from it, and its admin there becomes its owner here. Every page shows “Demo until <date>” at the top; after that day nobody of the church signs in (“Demo ended”). Nothing is deleted. Churches that are not demos work as before.',
      },
    ],
  },
  {
    id: '2026-12-19',
    date: '2026-12-16',
    title: { ro: 'Rolul Oaspete', en: 'The Guest role' },
    items: [
      {
        for: ['owner'],
        ro: 'Cine intră prima dată cu contul bisericii și nu era în Echipa apare acum ca Oaspete: vede evenimentele, programul și cântările (versuri, tonalități, acorduri), dar nu schimbă nimic și nu vede echipa sau ghidurile. Oaspeții stau sus în Echipa, fiecare cu „Dă rolul Membru” (un clic) și „Alt rol”. Notificarea „… a intrat în echipă” duce direct acolo. Rolurile celor care erau deja în echipă nu se schimbă.',
        en: 'Someone who signs in with the church account for the first time and was not in Team now appears as a Guest: they see the events, setlists and songs (lyrics, keys, chords), but change nothing and do not see the team or the guides. Guests sit at the top of Team, each with “Give the Member role” (one click) and “Other role”. The “… joined the team” notification leads straight there. The roles of people already in the team do not change.',
      },
    ],
  },
  {
    id: '2026-12-18',
    date: '2026-12-16',
    title: { ro: 'Persoane noi direct din contul bisericii', en: 'New people straight from the church account' },
    items: [
      {
        for: ['owner'],
        ro: 'Cine primește aplicația în contul bisericii (cont.sanctuaryvoice.com) intră direct, chiar dacă nu l-ai adăugat aici: apare în Echipa ca Oaspete, fără drepturi. Primești o notificare în aplicație „… a intrat în echipă”, iar linkul ei te duce la ei în Echipa, ca să le dai un rol. Nu se trimite niciun email.',
        en: 'Someone given the app in the church account (cont.sanctuaryvoice.com) comes straight in, even if you did not add them here: they appear in Team as a Guest, without rights. You get an in-app notification “… joined the team”, and its link takes you to them in Team, to give them a role. No email is sent.',
      },
    ],
  },
  {
    id: '2026-12-17',
    date: '2026-12-16',
    title: { ro: 'Intră cu contul bisericii', en: 'Sign in with your church account' },
    items: [
      {
        for: 'all',
        ro: 'Pagina de intrare poate oferi acum, primul, butonul „Intră cu contul bisericii”: același cont ca în Sanctuary Voice și în celelalte aplicații ale bisericii (cont.sanctuaryvoice.com). Apare când biserica îl pornește. Rolul tău și pozițiile tale din echipă rămân cum sunt; până atunci, și după aceea cât timp e lăsată, intri ca până acum, cu parola sau cu Face ID / amprentă.',
        en: 'The sign-in page can now offer, first, “Sign in with your church account”: the same account as in Sanctuary Voice and the church’s other apps (cont.sanctuaryvoice.com). It appears when the church turns it on. Your role and your positions in the team stay as they are; until then, and afterwards while it is kept, you sign in as before, with your password or with Face ID / fingerprint.',
      },
      {
        for: ['owner'],
        ro: 'Cine nu are acces cu contul bisericii vede o pagină „Fără acces” care îi spune să vorbească cu administratorul bisericii, în loc de o eroare. Ieșirea din aplicație îl scoate și din contul bisericii.',
        en: 'Someone without access through the church account sees a “No access” page that tells them to talk to the church admin, instead of an error. Signing out of the app also signs them out of the church account.',
      },
    ],
  },
  {
    id: '2026-12-16',
    date: '2026-12-16',
    title: { ro: 'O cântare nouă nu mai pleacă singură pe proiector; biblioteca arată mai curat', en: 'A new song no longer goes on the projector by itself; a tidier library' },
    items: [
      {
        for: ['live', 'screens', 'owner'],
        ro: 'Când dai click pe o altă cântare, proiectorul rămâne negru până alegi tu strofa (prima sau oricare); „Următorul” o arată de unde așteaptă. Așa merge mereu acum, nu mai e o setare: „Așteaptă strofa” a dispărut din Setări și din panoul Proiector. Versetele și anunțurile apar imediat, ca înainte.',
        en: 'When you click another song, the projector stays black until you pick its section (the first or any); “Next” shows it from where it waits. This is how it always works now, no longer a setting: “Wait for the section” is gone from Settings and the Projector panel. Verses and announcements show at once, as before.',
      },
      {
        for: ['library', 'school', 'owner'],
        ro: 'În Bibliotecă, când treci între „Biserica” și „Școala duminicală”, lista se golește pe loc și scrie „Se încarcă…” până vin cântările tabului ales. Înainte, câteva clipe rămâneau sub tabul nou cântările celuilalt.',
        en: 'In the Library, when you switch between “Church” and “Sunday school”, the list empties at once and says “Loading…” until the chosen tab’s songs arrive. Before, the other library’s songs stayed under the new tab for a moment.',
      },
      {
        for: 'all',
        ro: '„Urmăresc: Echipa / Proiectorul” (pagina Live și pagina de urmărire): fiecare buton e acum cât textul lui, așa că „Echipa (Lider / Prezentator)” stă pe un rând și pe tabletă, în loc să se rupă pe două.',
        en: '“Following: The team / The projector” (the Live page and the follow page): each button is now as wide as its words, so “The team (Leader / Presenter)” stays on one line on a tablet too instead of breaking onto two.',
      },
    ],
  },
  {
    id: '2026-12-14',
    date: '2026-12-14',
    title: { ro: 'Ecranul de traducere primește versurile traduse', en: 'The translation screen gets the translated lyrics' },
    items: [
      {
        for: ['screens', 'owner'],
        ro: 'Un ecran fixat pe traducere (sau proiectorul pe „Traducere · <limbă>”) primește acum traducerea cântărilor în limba lui, chiar dacă niciun participant nu ascultă în limba aceea în Sanctuary Voice. Aplicația îi spune singură lui Sanctuary Voice ce limbă arată ecranul, și din nou după fiecare reconectare.',
        en: 'A screen fixed on the translation (or the projector on “Translation · <language>”) now gets the song translation in its language, even when no participant follows that language in Sanctuary Voice. The app tells Sanctuary Voice by itself which language the screen shows, and again after every reconnection.',
      },
    ],
  },
  {
    id: '2026-12-13',
    date: '2026-12-13',
    title: { ro: 'Evenimente din poza programului; echipa află de cele noi', en: 'Events from a photo of the rota; the team hears about new ones' },
    items: [
      {
        for: ['live', 'owner'],
        ro: 'Traducerea cântărilor (puntea spre Sanctuary Voice) urmărește acum ce e pe proiector: când ții proiectorul și treci la strofa următoare sau la altă cântare (și una adăugată doar pe proiector), participanții primesc traducerea ei. Înainte rămânea la prima strofă.',
        en: 'Song translation (the Sanctuary Voice bridge) now follows what is on the projector: when you hold the projector and move to the next strophe or another song (one added only to the projector too), participants get its translation. Before, it stayed on the first strophe.',
      },
      {
        for: ['events', 'owner'],
        ro: 'Pe Evenimente, în „Planifică”, butonul „Din poză”: încarci poza programului de slujire (tabelul cu datele, orele, cine predică...) și AI-ul scoate evenimentele din ea. Le vezi pe toate înainte să fie create: corectezi numele, data, ora și nota, lași deoparte ce nu vrei, apoi „Creează”. Cine predică, îndemnul, sala etc. ajung în nota fiecărui eveniment. Poza nu e păstrată.',
        en: 'On Events, in “Plan”, the “From a photo” button: upload a picture of the service rota (the table with the dates, times, who preaches...) and the AI takes the events from it. You see them all before they are created: correct the name, date, time and note, leave out what you do not want, then “Create”. Who preaches, the prayer, the room etc. go into each event’s note. The photo is not kept.',
      },
      {
        for: 'all',
        ro: 'Când se adaugă evenimente noi, toată echipa primește o notificare (și pe telefon, dacă ai pornit notificările): „Eveniment nou: …” sau, când s-au adăugat mai multe deodată, una singură, „3 evenimente noi”, cu numele și datele lor. Vine la câteva minute după ultimul eveniment adăugat. O poți opri din Notificări → „Ce primești”.',
        en: 'When new events are added, the whole team gets a notification (on the phone too, if notifications are on): “New event: …” or, when several were added together, just one, “3 new events”, with their names and dates. It comes a few minutes after the last event was added. You can turn it off in Notifications → “What you receive”.',
      },
    ],
  },
  {
    id: '2026-12-07',
    date: '2026-12-07',
    title: { ro: 'Cântările pleacă singure la traducere', en: 'The songs go to translation by themselves' },
    items: [
      {
        for: ['screens', 'owner'],
        ro: 'Un ecran poate fi fixat pe traducere: Ecrane → „Ce arată acest ecran” → „Traducere · <limbă>” (și mărimea textului). Ecranul acela arată mereu traducerea live în limba aleasă, cu textul curgând de jos în sus, în fereastra lui, în timp ce celelalte ecrane arată cântările ca până acum. În consolă și pe pagina Live apare „Ecrane de traducere”: o atingere schimbă limba ecranului pe loc, iar alegerea rămâne. Fără punte de traducere sau cu limba indisponibilă, ecranul arată ecranul de așteptare; proiectorul nu se schimbă niciodată din cauza lui.',
        en: 'A screen can be fixed on the translation: Screens → “What this screen shows” → “Translation · <language>” (and the text size). That screen always shows the live translation in the chosen language, with the text flowing upwards, in its own window, while the other screens keep showing the songs as before. On the console and the Live page, “Translation screens” appears: a tap changes the screen’s language at once, and the choice stays. With no translation bridge, or the language unavailable, the screen shows the idle screen; the projector never changes because of it.',
      },
      {
        for: ['owner'],
        ro: 'Setări → Sanctuary Voice (când biserica e împerecheată): „Trimite automat cântările la traducere”. Pornit, un eveniment care intră live se conectează singur la evenimentul live din Sanctuary Voice și trimite cântările spre traducere, fără niciun pas pe eveniment; panoul „Traducere” spune că s-a conectat automat și de acolo poți deconecta sau opri trimiterea. Oprit (cum e acum), totul rămâne ca înainte. Cardul arată și adresa cu care e împerecheată biserica.',
        en: 'Settings → Sanctuary Voice (when the church is paired): “Send the songs to translation automatically”. On, an event that goes live connects itself to the live Sanctuary Voice event and sends the songs for translation, with no step on the event; the “Translation” panel says it connected automatically, and you can disconnect or stop sending from there. Off (as it is now), everything stays as before. The card also shows the address the church is paired with.',
      },
    ],
  },
  {
    id: '2026-12-06',
    date: '2026-12-06',
    title: { ro: 'Eticheta secțiunii, lângă tipul ei', en: 'The section’s label, next to its type' },
    items: [
      {
        for: ['screens', 'owner'],
        ro: '„Preia de urgență” e activ imediat ce ai cerut controlul proiectorului, fără numărătoarea de 5 secunde: tu decizi când e urgență. Ca și până acum, doar operatorii (dreptul Proiector) și proprietarul îl au, și cel care ținea proiectorul e anunțat.',
        en: '“Take over now” is live as soon as you have asked for control of the projector, without the 5-second countdown: you decide when it is an emergency. As before, only operators (the Projector right) and the owner have it, and whoever held the projector is told.',
      },
      {
        for: ['live', 'screens', 'owner'],
        ro: 'Pe pagina Live, sub program, cine ține proiectorul (și proprietarul, oricând) vede și cântările „Doar pe proiector” (puse de la consolă sau de pe pagina live), ca pe consolă: o atingere o arată pe proiector (proprietarul cere întâi proiectorul, dacă îl ține altcineva), ✕ o scoate. Restul echipei nu le vede în program, ca până acum.',
        en: 'On the Live page, under the Program, whoever holds the projector (and the owner, at any time) also sees the “Projector only” songs (added from the console or the live page), as on the console: a tap shows one on the projector (the owner asks for the projector first when someone else holds it), ✕ takes it off. The rest of the team does not see them in the Program, as before.',
      },
      {
        for: 'all',
        ro: 'O secțiune cu etichetă proprie arată tipul și eticheta, așa cum ai scris-o: „Refren · 3x”, nu doar „3x”. O secțiune cu etichetă nu mai numerotează celelalte: refrenul rămâne „Refren”, nu „Refren 1”. (O etichetă care începe cu numele tipului, „Refren final”, apare singură.)',
        en: 'A section with its own label shows its type and the label, as you wrote it: “Chorus · 3x”, not just “3x”. A labelled section no longer numbers the others: the chorus stays “Chorus”, not “Chorus 1”. (A label that starts with the type’s name, “Chorus final”, shows alone.)',
      },
    ],
  },
  {
    id: '2026-11-24',
    date: '2026-11-24',
    title: { ro: 'Acasă fără buton, „Începe programul”', en: 'Home without a button, “Start the programme”' },
    items: [
      {
        for: 'all',
        ro: 'Pe Acasă, după ce intri cu parola pe un telefon sau laptop cu Face ID / amprentă, apare o singură dată „Data viitoare intri cu Face ID sau amprentă?”: apeși „Adaugă”, confirmi cu fața sau cu amprenta și gata, nu mai scrii parola pe acel dispozitiv. „Nu acum” nu te mai întreabă; poți adăuga oricând din „Profilul meu”.',
        en: 'On Home, after you sign in with the password on a phone or laptop with Face ID / a fingerprint, “Sign in with Face ID or a fingerprint next time?” appears once: press “Add”, confirm with your face or fingerprint, and you no longer type the password on that device. “Not now” stops asking; you can add it any time from “My profile”.',
      },
      {
        for: 'all',
        ro: 'Tabul „Echipa” al evenimentului arată participarea ca pe Acasă: cercuri colorate după răspuns (Vin / Poate / Nu pot / fără răspuns), cu prenumele sub ele; nu mai repetă titlul „Echipa”, iar pozițiile au titlul lor, „Pe poziții”, cu rezumatul lor („Pe poziții: 4 confirmați · 1 așteaptă · 0 nu pot”), ca să nu se confunde cu răspunsurile la invitație.',
        en: 'The event’s “Team” tab shows attendance as Home does: circles coloured by the answer (Yes / Maybe / No / no answer) with the first names under them; it no longer repeats the “Team” title, and the positions have their own heading, “On positions”, with their own summary (“On positions: 4 confirmed · 1 waiting · 0 cannot”), so it is not mistaken for the invitation’s answers.',
      },
      {
        for: 'all',
        ro: 'Pe Acasă, la „Echipa”, răspunsul fiecăruia colorează tot cercul (verde Vin, galben Poate, roșu Nu pot, gri fără răspuns), iar sub inițiale e prenumele cu inițiala numelui, mic.',
        en: 'On Home, under “Team”, each person’s answer colours the whole circle (green Yes, yellow Maybe, red No, grey no answer), and the first name with the surname’s initial sits small under the initials.',
      },
      {
        for: ['owner'],
        ro: 'Echipa → Roluri: drepturile unui rol stau în patru grupe (Cântări, Evenimente, Live, Ghiduri), cu texte mai scurte; sunt aceleași opt drepturi, nimic nu s-a schimbat la rolurile existente.',
        en: 'Team → Roles: a role’s rights come in four groups (Songs, Events, Live, Guides), with shorter texts; they are the same eight rights, nothing changed on the existing roles.',
      },
      {
        for: ['screens'],
        ro: 'Cine are dreptul „Proiectorul” (operatorii) vede acum în „Mai mult” → Setări grupul „Proiector”: ceasul, gama, acordurile, „Așteaptă strofa”, fundalurile implicite, logo-ul, marginea de siguranță și formatul orei. Restul setărilor rămân ale proprietarului.',
        en: 'Whoever has the “Projector” right (the operators) now sees in “More” → Settings the “Projector” group: the clock, key, chords, “Wait for the section”, the default backgrounds, the logo, the safe margin and the time format. The other settings stay the owner’s.',
      },
      {
        for: 'all',
        ro: 'Intrare cu Face ID sau amprentă, fără parolă. Pe pagina de intrare ai „Intră cu Face ID sau amprentă” (și cheia îți apare în câmpul de email); o adaugi o dată pe fiecare dispozitiv din „Mai mult → Profilul meu → Face ID / amprentă”. Cine primește o invitație nouă poate intra direct cu fața sau amprenta, fără să-și aleagă o parolă; la fel cine a intrat cu o parolă temporară. Parola rămâne ca variantă de rezervă.',
        en: 'Sign in with Face ID or a fingerprint, without a password. The sign-in page has “Sign in with Face ID or fingerprint” (the key is offered in the email field too); add it once per device from “More → My profile → Face ID / fingerprint”. Anyone with a new invitation can go straight in with their face or fingerprint, without choosing a password; so can anyone who signed in with a temporary password. The password stays as the fallback.',
      },
      {
        for: 'all',
        ro: '„Doar text” (versurile fără acorduri) e acum peste tot unde apar versuri: și pe pagina live, lângă „C · Do”, și pe pagina evenimentului, la cântarea deschisă din program. E o singură alegere pe dispozitivul tău: o schimbi într-un loc și o au toate (pagina cântării, versurile mari, pagina echipei, aranjarea).',
        en: '“Lyrics only” (the words without their chords) is now everywhere lyrics show: on the live page too, next to “C · Do”, and on the event page, on the song opened from the Program. It is one choice on your device: change it in one place and every view has it (the song page, the big lyrics, the team page, the arrangement).',
      },
      {
        for: 'all',
        ro: 'Pe Acasă, cântările stau strânse sub „Program” cu o săgeată în jos: o atingi și lista se deschide.',
        en: 'On Home, the songs are folded under “Program” with a down arrow: tap it and the list opens.',
      },
      {
        for: ['events'],
        ro: 'Înainte de eveniment, Acasă nu mai are buton: atingi numele evenimentului și se deschide pagina lui, de unde pregătești și pornești cu „Începe programul” (în locul lui „Live” / „Pornește live”).',
        en: 'Before the event, Home has no button any more: tap the event’s name to open its page, where you prepare and start it with “Start the programme” (instead of “Live” / “Start live”).',
      },
      {
        for: ['events'],
        ro: 'În programul evenimentului, „Ton” stă acum pe un singur rând, iar sub el e bifa „Cu acorduri”. Debifată („Fără acorduri”), echipa vede la acea cântare doar versurile.',
        en: 'In the event programme, “Key” is now on one row, with the “With chords” check under it. Unchecked (“Without chords”), the team sees only the lyrics of that song.',
      },
      {
        for: 'all',
        ro: 'Când liderul alege „Fără acorduri” la o cântare, o vezi doar cu versuri (pe Acasă, pe pagina evenimentului și live).',
        en: 'When the leader picks “Without chords” for a song, you see it with lyrics only (on Home, the event page and live).',
      },
    ],
  },
  {
    id: '2026-11-23',
    date: '2026-11-23',
    title: { ro: 'Acasă, mai clară', en: 'A clearer Home' },
    items: [
      {
        for: 'all',
        ro: 'Acasă e acum un singur card pentru următorul eveniment: sus ziua și ora, apoi răspunsul tău (Vin / Poate / Nu pot) și pozițiile tale, apoi cântările, cu gama fiecăreia alături. Atingi o cântare și vezi versurile pe loc. Alături (sau dedesubt pe telefon), „Săptămânile următoare” arată unde ești programat.',
        en: 'Home is now one card for the next event: the day and time at the top, then your answer (Yes / Maybe / No) and your positions, then the songs with each key beside them. Tap a song to read the lyrics in place. Beside it (below on a phone), “The weeks ahead” shows where you serve.',
      },
      {
        for: ['events'],
        ro: '„Acțiuni rapide” au plecat de pe Acasă: „+ Eveniment nou” e pe pagina Evenimente. „Instalează aplicația” rămâne în Mai mult.',
        en: '“Quick actions” left Home: “+ New event” is on the Events page. “Install the app” stays in More.',
      },
      {
        for: ['owner'],
        ro: 'Echipa e mai compactă: fiecare rând e doar numele. Emailul, rolul, starea contului, ultima intrare, pozițiile și indisponibilitățile sunt pe fișa persoanei (săgeata › de lângă nume), iar acțiunile (Editează, linkurile pe email, Resetează parola, Dezactivează / Reactivează, Șterge definitiv) într-un meniu „⋯” în colțul rândului.',
        en: 'Team is more compact: each row is just the name. The email, role, account status, last sign-in, positions and unavailability are on the person’s sheet (the › next to the name), and the actions (Edit, the email links, Reset password, Deactivate / Reactivate, Delete for good) in a “⋯” menu in the row’s corner.',
      },
      {
        for: 'all',
        ro: 'Aceleași cuvinte peste tot: butonul care pornește evenimentul se numește „Pornește live” și pe pagina live și la consolă (nu „Pornește evenimentul”); editorul programului se deschide din „Pregătește” și de pe pagina evenimentului (nu „Editează”); vederea redusă a paginii live e „Compact” și pe pagina evenimentului.',
        en: 'The same words everywhere: the button that starts the event reads “Start live” on the live page and the console too (not “Start the event”); the Program editor opens from “Prepare” on the event page as well (not “Edit”); the live page’s reduced view is “Compact” on the event page too.',
      },
      {
        for: ['owner'],
        ro: 'Setările sunt acum în trei grupe, ca taburi: „Biserica” (notație, temă, ziua slujbei, email), „Proiector” (margine, ceas, formatul orei, gama, acorduri, „Așteaptă strofa”, fundaluri, logo) și „Avansat” (Sanctuary Voice, Pexels, AI, spațiu, backup). Grupul deschis rămâne în adresă; „Mergi la backup” de pe Acasă deschide direct „Avansat”.',
        en: 'Settings now come in three groups, as tabs: “Church” (notation, theme, service day, email), “Projector” (margin, clock, time format, key, chords, “Wait for the section”, backgrounds, logo) and “Advanced” (Sanctuary Voice, Pexels, AI, storage, backup). The open group stays in the address; “Go to backup” on Home opens “Advanced” directly.',
      },
      {
        for: ['events'],
        ro: 'În editorul programului, bara de adăugare are acum două butoane: „+ Cântare” (ce adaugi de fiecare dată) și „Altele ▾”, unde stau Verset, Video, Anunț, Predică, Rugăciune, Altceva, „10 cântări la întâmplare” și „Idei de cântări” (cutia cu idei apare doar când o ceri). La „+ Eveniment nou”, butonul „Creează evenimentul” rămâne la vedere în timp ce derulezi formularul: cu numele, data și ora deja puse, îl creezi dintr-o atingere.',
        en: 'In the Program editor the add bar has two buttons now: “+ Song” (what you add every time) and “More ▾”, holding Verse, Video, Announcement, Sermon, Prayer, Other, “10 random songs” and “Song ideas” (the ideas box shows only when asked for). In “+ New event” the “Create the event” button stays in view while the form scrolls: with the name, date and time already filled in, one tap creates it.',
      },
      {
        for: ['live'],
        ro: 'Pe pagina live și la consolă, panoul Proiector s-a simplificat: la vedere rămân previzualizarea și Cântare / Logo / Ecran negru. Fundalul, ceasul, gama, acordurile, „Așteaptă strofa” și video-ul stau sub rândul „Setări proiector”, care spune ce e pornit („Ceas ↘ · Acorduri”); îl deschizi când ai nevoie și rămâne cum l-ai lăsat pe dispozitivul tău. Un video pregătit îl deschide singur. Tastele K, G, C merg și când e închis.',
        en: 'On the live page and the console the Projector panel got simpler: the preview and Song / Logo / Black stay in view. The background, clock, key, chords, “Wait for the section” and the video sit under the “Projector settings” row, which says what is on (“Clock ↘ · Chords”); open it when needed and it stays as you left it on your device. A prepared video opens it by itself. The keys K, G, C work while it is closed.',
      },
      {
        for: 'all',
        ro: 'Retușuri de interfață. Pe pagina evenimentului, când taburile nu încap pe ecran, marginea lor se estompează ca să vezi că mai sunt la dreapta; sub taburi nu mai apare titlul „Program” încă o dată, iar în editor rămâne un singur sfat (nu două). Pe pagina cântării, tonul, tematica, „Cum se cântă” și istoricul stau la aceeași distanță, iar explicația de la „Negativ” s-a mutat într-un „i”. La Echipa, pe telefon, butoanele unei persoane încap câte două pe rând. Textul selectat, cursorul și bara de derulare au culorile aplicației.',
        en: 'Interface touch-ups. On the event page, when the tabs do not fit the screen their edge fades so you can tell more are to the right; the “Program” title no longer repeats under the tabs, and the editor keeps one tip (not two). On the song page the key, themes, “How it is sung” and the history share one rhythm, and the “Backing track” explanation moved into an “i”. On Team, on a phone, a person’s buttons fit two per row. Selected text, the caret and the scrollbar take the app’s colours.',
      },
    ],
  },
  {
    id: '2026-11-22',
    date: '2026-11-22',
    title: { ro: 'Proiector și echipă', en: 'Projector and team' },
    items: [
      {
        for: ['live'],
        ro: 'Două reguli noi pentru proiector. „Așteaptă strofa” (panoul Proiector pe pagina live și la consolă; implicitul în Setări): când treci pe o altă cântare, ecranul rămâne negru până alegi tu strofa, prima sau oricare; versetele și anunțurile apar imediat. Și: dacă ai pus proiectorul pe Negru sau Logo, o mutare sau o strofă nu îl mai aduce înapoi pe cântare; revine doar când apeși tu „Cântare”, ca să poți lucra la program în timp ce în sală se întâmplă altceva.',
        en: 'Two new projector rules. “Wait for the section” (the Projector panel on the live page and the console; the default in Settings): moving to another song keeps the screen black until you pick its section, the first or any; verses and announcements show at once. And: once you set the projector to Black or Logo, a move or a section no longer brings the song back; it returns only when you press “Song”, so you can work on the Program while something else happens in the hall.',
      },
      {
        for: ['live'],
        ro: 'Oriunde adaugi o cântare ai acum ambele opțiuni, în orice moment al evenimentului: „Adaugă” / „În setlist” (echipa o vede) sau „Doar pe proiector” (echipa nu o vede; intră după programul echipei). La consolă și pe pagina live, în tabul „Adaugă”; pe pagina evenimentului, în fereastra „Adaugă o cântare”. Cântările „doar pe proiector” apar pe pagina evenimentului într-o secțiune separată sub program, cu ✕ ca să le scoți. Dacă te răzgândești, eticheta „DOAR PROIECTOR” din consolă e buton: o apăsare îți oferă „Pune în setlist”, a doua o mută în programul echipei (pe pagina evenimentului: butonul „În setlist”).',
        en: 'Wherever you add a song you now have both options, at any moment of the event: “Add” / “In the setlist” (the team sees it) or “Projector only” (the team does not see it; it goes after the team’s Program). On the console and the live page in the “Add” tab; on the event page in the “Add a song” dialog. The “projector only” songs show on the event page in a section of their own under the Program, with ✕ to take them out. Changed your mind? The “PROJECTOR ONLY” tag in the console is a button: one press offers “Put in the setlist”, the next moves the song into the team’s Program (on the event page: the “In the setlist” button).',
      },
      {
        for: ['screens', 'owner'],
        ro: 'Preluarea de urgență a proiectorului: după ce ceri controlul (de la un lider sau prezentator care s-a încurcat, a rămas fără baterie sau are ecranul blocat), lângă „Cerere trimisă” apare „Preia de urgență”, cu numărătoare 5…1. După numărătoare îl poți apăsa și proiectorul e al tău fără acceptul celuilalt; el e anunțat. Doar operatorii (dreptul Proiector) și proprietarul îl au.',
        en: 'Emergency take-over of the projector: after you ask for control (from a leader or presenter who got stuck, ran out of battery or has a frozen screen), “Take over now” appears next to “Request sent”, counting down 5…1. After the countdown you can press it and the projector is yours without the other’s consent; they are told. Only operators (the Projector right) and the owner have it.',
      },
      {
        for: ['events', 'live'],
        ro: 'La o cântare din program poți scrie „Cine cântă” la acest eveniment (de ex. Alina); numele din echipă îți sunt propuse când scrii. Apare sub cântare în program, pe pagina live, la consolă și pe telefonul echipei; pe proiector nu.',
        en: 'On a song in the Program you can set “Who sings” at this event (say, Alina); the team’s names are offered as you type. It shows under the song in the Program, on the live page, in the console and on the team’s phones; never on the projector.',
      },
      {
        for: ['owner'],
        ro: '„Adaugă persoană” are și pozițiile în echipă (Voce, Chitară, …), ca la „Editează”: le bifezi odată cu rolul, nu mai trebuie să revii după ce creezi contul.',
        en: '“Add a person” has the team positions too (Vocals, Guitar, …), as “Edit” does: tick them with the role, no need to come back after creating the account.',
      },
      {
        for: ['schedule'],
        ro: 'Echipa → Poziții: sub fiecare poziție scrie cine o are în profil (de ex. Voce: Ana, Bob), sau „nimeni în profil”, iar cu „Persoane” pui sau scoți oameni de pe poziție direct de acolo. E același lucru ca pozițiile din profil, deci se vede peste tot: la Persoane, la programare și la „Vin”.',
        en: 'Team → Positions: under every position you see who has it in their profile (say, Vocals: Ana, Bob), or “nobody in the profile”, and “People” adds or removes people on the position right there. It is the same as the profile’s positions, so it shows everywhere: People, scheduling and “Yes”.',
      },
      {
        for: ['owner'],
        ro: 'Echipa → Roluri: o singură listă, rolurile de bază și cele create de tine arată și se editează la fel (nume, emoji, pe ce pagină se deschide un eveniment, ce poate). La un rol de bază „Se deschide ca” rămâne fix, fiindcă rolul este chiar acea pagină, și în loc de ștergere are „Revino la implicit”. Mesajul de la Persoane nu mai rămâne afișat când treci pe alt tab.',
        en: 'Team → Roles: one list; the built-in roles and the ones you create look and edit the same way (name, emoji, which page an event opens on, what it can do). On a built-in role “Opens as” stays fixed, since the role is that very page, and instead of deleting it has “Back to the default”. The message from People no longer lingers when you switch tabs.',
      },
      {
        for: 'all',
        ro: 'Programarea echipei fără să pui fiecare persoană pe poziție: liderul trimite invitația la toți, iar cine răspunde „Vin” (în aplicație sau din email) e trecut singur, confirmat, pe pozițiile lui obișnuite din profil (de ex. Voce). Dacă schimbă în „Poate” sau „Nu pot”, iese de pe ele. Liderul vede în notificare și pe ce poziții a intrat; pe cei fără poziții în profil îi pune tot el.',
        en: 'Scheduling the team without placing each person on a position: the leader sends the invitation to everyone, and whoever answers “Yes” (in the app or from the email) is put on their usual positions from the profile (say, Vocals) by themselves, confirmed. Changing to “Maybe” or “No” takes them off again. The leader’s notification names the positions; the ones with no positions in the profile the leader still places.',
      },
      {
        for: 'all',
        ro: 'Paginile încep mai sus: explicația de sub titlu s-a mutat într-un buton rotund „i” lângă titlu, la Echipa (unde spune despre ce e tabul deschis), Ecrane, Profilul meu, Ghiduri și Platformă. O atingere o arată; restul timpului nu mai ocupă loc. La Echipa, tabul „Indisponibilități” se numește acum „Absențe”, ca cele patru taburi să încapă pe un rând pe telefon.',
        en: 'Pages start higher: the explanation under the title moved into a round “i” next to it, on Team (where it tells what the open tab is about), Screens, My profile, Guides and Platform. A tap shows it; the rest of the time it takes no room. On Team, the “Unavailability” tab is now “Absences”, so the four tabs fit on one row on a phone.',
      },
    ],
  },
  {
    id: '2026-10-24',
    date: '2026-10-24',
    title: { ro: 'Detectarea gamei', en: 'Key detection' },
    items: [
      {
        for: ['library'],
        ro: 'Filtrul „Tema” din bibliotecă (și din alegerea cântărilor pentru program) are opțiunea „Fără temă (n)”: arată doar cântările care nu au nicio temă, ca să le găsești ușor pe cele de completat. Când pui o temă din rând, cântarea iese din listă.',
        en: 'The library’s “Theme” filter (and the song picker’s) has a “No theme (n)” option: it lists only the songs with no theme at all, so the ones still to tag are easy to find. Setting a theme from the row takes the song out of the list.',
      },
      {
        for: ['library'],
        ro: '„Acorduri și teme de pe resurse” (meniul ⋯ din bibliotecă) verifică acum toate cântările, nu doar pe cele fără acorduri sau fără teme: o cântare care are deja o temă primește și temele diferite pe care le are pe resursecrestine.ro. Acordurile vin în continuare doar unde lipsesc. Atât aici, cât și la „Verifică tematica pe resurse” de pe cântare, cântarea de pe site e recunoscută și după text, nu doar după titlul identic: un titlu scris puțin altfel în caietul vostru nu mai înseamnă „nu am găsit”.',
        en: '“Chords and themes from resurse” (the library’s ⋯ menu) now checks every song, not only those without chords or themes: a song that already has a theme also gets the other themes resursecrestine.ro has for it. The chords still come only where there are none. Both here and in “Check the themes on resurse” on a song, the site’s song is recognised by its text too, not only by an identical title: a title spelled a little differently in your songbook no longer means “not found”.',
      },
      {
        for: ['live'],
        ro: 'Elementele „Doar pe proiector” stau mereu la sfârșitul listei de la consolă, după programul liderului, ca să nu-i strice ordinea; le arăți cu o atingere pe ele. Unul pus din greșeală se scoate cu ✕ din dreptul lui (dacă proiectorul era pe el, revine la poziția echipei); ceilalți de pe paginile live sunt anunțați.',
        en: '“Projector only” items always sit at the end of the console’s list, after the leader’s Program, so they never disturb its order; a tap shows one. One added by mistake goes with the ✕ next to it (the projector on it goes back to the team’s place); the others on live pages are told.',
      },
      {
        for: ['leader', 'owner'],
        ro: 'Pe pagina evenimentului, liderul are butonul „Program compact”: deschide direct vederea compactă a paginii live (înainte de pornire și în timpul live), fără să treacă prin Versuri mari. Butoanele de pe pagina evenimentului trec pe un al doilea rând când nu încap, cu textul întreg.',
        en: 'On the event page, the leader has a “Compact Program” button: it opens the live page’s compact view straight away (before the start and while live), without going through Big lyrics. The event page’s buttons wrap onto a second row when they do not fit, with their whole labels.',
      },
      {
        for: ['live'],
        ro: 'Vederea compactă a paginii live e mai strânsă: tonul stă pe același rând cu titlul, scrisul e mai mic, deci încap de două ori mai multe cântări pe ecran. O atingere pe o cântare îi deschide previzualizarea sub rând (și în timpul live); o atingere pe o secțiune din ea trimite echipa acolo. Când urmărești proiectorul altcuiva, atingerile pe program nu mai trimit nimic (vedere doar de citit), în loc să dea eroare.',
        en: 'The live page’s compact view is tighter: the key sits on the title’s line and the type is smaller, so twice as many songs fit on the screen. A tap on a song opens its preview under the row (while live too); a tap on a section in it sends the team there. While following someone else’s projector, taps on the Program send nothing (a read-only view) instead of an error.',
      },
      {
        for: ['live'],
        ro: 'Pe pagina live, în program (și în vederea compactă), o atingere pe eticheta tonului („Ton Re” sau „fără ton”) deschide alegerea gamei chiar sub rând, ca pe Acasă: la o cântare cu ton alegi gama pentru acest eveniment; la una fără ton alegi tonul (cu comutatorul „minor”), care se salvează în bibliotecă.',
        en: 'On the live page, in the Program (and in the compact view), a tap on the key badge (“Key D” or “no key”) opens the key choice right under the row, as on Home: for a song with a key you pick the key for this event; for one without, you pick its key (with the “minor” switch), saved in the library.',
      },
      {
        for: ['live'],
        ro: 'Cine ține proiectorul îl controlează, indiferent de rol. Până acum, când proiectorul era la proprietar sau la lider, toți cei cu rol de eveniment mutau aceeași poziție și proiectorul o urma. Acum doar mutările deținătorului ajung pe ecran (și trag echipa după ele); ce mută ceilalți vede doar echipa, pe telefoanele ei. Fondul, logo-ul și negrul sunt tot ale deținătorului. Controlul se cere și se predă ca înainte.',
        en: 'Whoever holds the projector controls it, whatever their role. Until now, with the projector held by the owner or the leader, everyone with an event role moved the same position and the projector followed. Now only the holder’s moves reach the screen (and take the team along); what the others move is seen by the team only, on their phones. Background, logo and black stay the holder’s. Control is asked for and handed over as before.',
      },
      {
        for: ['live'],
        ro: 'Pe pagina live, „Vedere: Complet | Compact” apare doar la lider (ceilalți au mereu pagina completă). Pe ecran lat, coloana programului de pe pagina live și de la consolă se termină la marginea de jos a ecranului oriunde ar începe, așa că ultima cântare e la îndemână fără să derulezi pagina.',
        en: 'On the live page, “View: Full | Compact” shows for the leader only (the others always get the full page). On wide screens, the Program column on the live page and in the console ends at the bottom of the screen wherever it starts, so the last song is reachable without scrolling the page.',
      },
      {
        for: ['live'],
        ro: 'Pe pagina live și la consolă, fiecare cântare din program are în față o bifă rotundă: se umple singură când proiectorul a arătat cântarea, iar acum o poți pune sau scoate și cu o atingere (de ex. o cântare cântată fără proiector). În vederea compactă, cine are dreptul la evenimente poate muta cântările trăgând de ≡, ca în editor.',
        en: 'On the live page and in the console, every song in the Program has a round tick in front: it fills on its own once the projector showed the song, and now a tap sets or clears it too (say, a song sung without the projector). In the compact view, whoever has the events right can move songs by dragging ≡, as in the editor.',
      },
      {
        for: ['live'],
        ro: 'La consola operatorului și pe pagina live, coloana programului are două taburi: „Program” și „Adaugă” (cântare nouă, căutare în bibliotecă și pe resurse, propuneri). Se vede unul singur, pe toată înălțimea, deci programul arată mult mai multe cântări; pe „Adaugă” apare numărul propunerilor deschise. Pe pagina live, adăugarea în timpul slujbei e nouă: până acum era doar la consolă. „În setlist” merge și înainte de pornire (pune cântarea la sfârșitul programului); „Doar pe proiector” doar în timpul live. Alegerea tabului se ține minte pe dispozitiv.',
        en: 'In the operator console and on the live page, the Program column has two tabs: “Program” and “Add” (new song, library and resurse search, proposals). One shows at a time, full height, so the running order shows many more songs; “Add” carries the count of open proposals. On the live page, adding during the service is new: until now it was only in the console. “Into the setlist” works before the start too (the song goes to the end of the Program); “Projector only” is for live only. The tab choice is kept on the device.',
      },
      {
        for: ['screens'],
        ro: 'Pe pagina evenimentului, „Pornește live” pornește evenimentul direct și deschide pagina live, într-un singur pas: nu mai e nevoie să apeși încă o dată „Pornește live” acolo. Dacă alt eveniment e live, întreabă întâi dacă îl încheie.',
        en: 'On the event page, “Start live” now starts the event straight away and opens the live page, in one step: no second “Start live” there. If another event is live, it first asks whether to end it.',
      },
      {
        for: 'all',
        ro: 'În „Mai mult”, sub nume, rolul de membru se numește acum „membru worship”, în pereche cu „lider worship”.',
        en: 'In “More”, under the name, the member role is now called “worship team member”, in step with “worship leader”.',
      },
      {
        for: ['events'],
        ro: 'Pe Acasă, când atingi gama unei cântări din program, alegerea gamei se deschide chiar sub rândul ei, ca o fereastră mică, nu la capătul listei.',
        en: 'On Home, when you tap a song’s key in the running order, the key choice opens right under its row, as a small popover, not at the end of the list.',
      },
      {
        for: ['events'],
        ro: 'În editorul evenimentului, bara de jos cu „Șterge evenimentul” și „Salvează” a dispărut: programul are tot ecranul. „Salvează” apare singur, jos, doar când ai modificări nesalvate (și dispare după salvare). „Șterge evenimentul” e în meniul „⋯” de lângă acțiuni.',
        en: 'In the event editor, the bottom bar with “Delete event” and “Save” is gone: the running order has the whole screen. “Save” shows up at the bottom on its own only while there are unsaved changes (and goes after saving). “Delete event” is in the “⋯” menu next to the actions.',
      },
      {
        for: 'all',
        ro: 'În Versuri mari, cu „Doar text”, textul mărit cu A+ nu se mai taie la marginea ecranului: rândurile lungi se împart pe lățimea ecranului și textul curge în jos, cu derulare.',
        en: 'In Big lyrics, with “Text only”, text enlarged with A+ is no longer cut at the edge of the screen: long lines wrap to the screen’s width and the text runs down, with scrolling.',
      },
      {
        for: ['live'],
        ro: 'Pe pagina live, când evenimentul e pornit, cântarea de pe proiector care are negativ arată playerul „Negativ” sus pe pagină (și în vederea compactă): pornești negativul de pe telefon sau laptop, ca de la consola operatorului. Se aude pe dispozitivul pe care apeși play. În Versuri mari, același negativ se pornește și se oprește din bara de sus (▶ / ⏸).',
        en: 'On the live page, once the event is running, the song on the projector that has a backing track shows the “Backing track” player at the top of the page (in the compact view too): start it from the phone or laptop, as from the operator console. It plays on the device where you press play. In Big lyrics, the same track plays and pauses from the top bar (▶ / ⏸).',
      },
      {
        for: ['live'],
        ro: 'Pe pagina live, în program (și în vederea compactă), tonul fiecărei cântări e o etichetă colorată, ușor de văzut; o cântare fără ton setat în bibliotecă spune „fără ton”, în loc să nu arate nimic (tonul se setează din pagina cântării).',
        en: 'On the live page, in the Program (and in the compact view), each song’s key is a coloured badge, easy to spot; a song with no key set in the library says “no key” instead of showing nothing (the key is set on the song page).',
      },
      {
        for: ['events'],
        ro: 'În editorul evenimentului, ordinea programului se schimbă trăgând: ții apăsat pe ≡ din dreptul cântării și o muți în sus sau în jos, cu degetul sau cu mouse-ul. Săgețile ↑ ↓ au dispărut; cu tastatura, ≡ selectat și săgeți sus/jos.',
        en: 'In the event editor, the running order changes by dragging: hold ≡ next to the song and move it up or down, with a finger or the mouse. The ↑ ↓ arrows are gone; with the keyboard, focus ≡ and use the arrow keys.',
      },
      {
        for: 'all',
        ro: 'Pe iPhone, în Versuri mari ținut vertical, bara de sus („Doar text”, A−, A+, ×) stătea sub ceasul telefonului; acum rămâne vizibilă. Pe pagina echipei, la „Propune o cântare”, lista de cântări nu se derula pe telefon; acum se derulează.',
        en: 'On iPhone, in Big lyrics held upright, the top bar (“Text only”, A−, A+, ×) sat under the phone’s clock; now it stays visible. On the team page, in “Propose a song”, the song list would not scroll on phones; now it does.',
      },
      {
        for: 'all',
        ro: 'O atingere pe notificarea „Ești programat” deschide pagina evenimentului direct pe tabul Echipa, cu „Vin” / „Nu pot”, și când aplicația era deja deschisă pe altă pagină (pe iPhone rămânea unde era). Liderul și proprietarul răspund la propriile poziții și din editorul evenimentului. Notificările push ajung la cine e conectat acum pe telefon, nu la cine a fost conectat înainte pe același telefon; după deconectare, telefonul nu mai primește nimic până nu se conectează cineva.',
        en: 'A tap on the “You are scheduled” notification opens the event page straight on the Team tab, with “I’m in” / “I can’t”, even when the app was already open on another page (on iPhone it stayed where it was). The leader and the owner answer their own positions from the event editor too. Push notifications reach whoever is signed in on the phone now, not whoever was signed in before on the same phone; after signing out the phone gets nothing until someone signs in.',
      },
      {
        for: ['schedule', 'events'],
        ro: 'În editorul evenimentului, taburile Echipa, Propuneri, Proiector și Traducere derulează în cadrul lor, iar bara cu „Salvează” și „Șterge evenimentul” rămâne jos pe ecran. La echipă, o persoană căreia nu i-a fost trimisă încă programarea apare „netrimisă”, nu „așteaptă răspuns”, iar rezumatul le numără separat („3 netrimise”).',
        en: 'In the event editor, the Team, Proposals, Projector and Translation tabs scroll in their own pane, and the bar with “Save” and “Delete event” stays at the bottom of the screen. In the team, a person the schedule has not been sent to yet shows “not sent yet”, not “waiting for an answer”, and the summary counts them apart (“3 not sent yet”).',
      },
      {
        for: 'all',
        ro: 'Cine are mai multe poziții la același eveniment primește o singură notificare, cu toate pozițiile în ea (de ex. „Ești programat: Chitară, Voce”). Dacă liderul mai adaugă o poziție și trimite din nou, notificarea necitită se completează, nu se dublează.',
        en: 'Whoever holds several positions at the same event gets a single notification naming all of them (e.g. “You are scheduled: Guitar, Vocals”). If the leader adds a position and sends again, the unread notification is completed, not doubled.',
      },
      {
        for: ['library', 'school'],
        ro: 'Meniul „⋯” din Bibliotecă (exportă, importă, detectează gama la toate, acorduri și teme de pe resurse) este acum doar al proprietarului. Cântările se adaugă și se editează ca până acum.',
        en: 'The Library’s “⋯” menu (export, import, detect every key, chords and themes from resurse) is now the owner’s alone. Songs are added and edited as before.',
      },
      {
        for: ['library', 'school'],
        ro: 'În Bibliotecă, meniul „⋯” are „Acorduri și teme de pe resurse”: cântările fără acorduri sau fără teme sunt căutate pe resursecrestine.ro după titlu, una câte una. Când site-ul are aceeași cântare, acordurile vin peste rândurile voastre (textul rămâne cum e), temele se adaugă, iar tonul se pune doar unde lipsește. La sfârșit vezi un raport: ce a primit acorduri, ce a primit doar teme, ce nu s-a găsit sau are alt text (cu „Caută pe resurse” lângă).',
        en: 'In the Library, the “⋯” menu has “Chords and themes from resurse”: the songs without chords or themes are looked up on resursecrestine.ro by title, one by one. When the site has the same song, its chords go over your own lines (the text stays as it is), its themes are added, and the key is set only where none is set. At the end a report shows what got chords, what got only themes, what was not found or has another text (with “Search on resurse” beside it).',
      },
      {
        for: ['library', 'school'],
        ro: 'La import, o cântare care există deja nu mai pierde nimic din ce are: tonul, autorul, temele, „Cum se cântă”, fundalul și negativul rămân. „Actualizează cele existente” îi schimbă doar textul, iar temele din fișier (de ex. „Caietul bisericii”) se adaugă la ea și când o sari.',
        en: 'On import, a song that already exists no longer loses what it has: its key, author, themes, “How it is sung”, background and backing track stay. “Update existing songs” changes only its text, and the file’s themes (e.g. “Church booklet”) are added to it even when it is skipped.',
      },
      {
        for: ['events'],
        ro: 'Pe Acasă, cardul are o singură cântare deschisă: când atingi altă cântare (rândul ei sau gama ei), cântarea și alegerea gamei de dinainte se închid.',
        en: 'On Home the card keeps one song open: when you tap another song (its row or its key), the previous song and its key choice close.',
      },
      {
        for: ['library', 'school', 'events', 'live'],
        ro: 'În foaia de aranjare, pe tabul „Ordinea” există acum rândul „Adaugă: + V1 + C …”, câte un buton pe secțiune. Apeși „+ C”, refrenul rămâne în așteptare, apoi atingi strofa după care îl pui (sau „La început”); „Renunță” îl lasă deoparte. Și mai scurt: ții apăsată o strofă din ordine (o jumătate de secundă, cu o mică vibrație) și copia ei așteaptă la fel locul. Pe telefon nu mai treci pe tabul „Cântarea” ca să adaugi o strofă.',
        en: 'In the arrange sheet, the “Order” tab now has the row “Add: + V1 + C …”, one button per section. Tap “+ C”, the chorus waits, then tap the section after which it goes (or “At the start”); “Never mind” leaves it out. Shorter still: hold a section of the order (half a second, a small buzz) and its copy waits for its place the same way. On a phone you no longer switch to the “Song” tab to add a section.',
      },
      {
        for: 'all',
        ro: 'Cântarea se deschide la fel peste tot, ca pe Acasă: pe pagina evenimentului, o atingere pe o cântare arată toată cântarea, iar o atingere pe o strofă o deschide mare („Versuri mari”), cu glisare stânga / dreapta prin cântări. În „Versuri mari”, o atingere pe text arată toată cântarea (pe ecrane late și butonul „Toată cântarea”); atingi o strofă și revii la ea mare. Pe pagina live a liderului și în consola operatorului, strofa atinsă acolo mută și live-ul. Înainte de pornire, „Versuri mari” de pe Acasă deschide prima cântare mare, iar pe pagina live rândurile programului deschid cântarea la fel.',
        en: 'A song opens the same way everywhere, as on Home: on the event page a tap on a song shows the whole song, and a tap on a section opens it large (“Big lyrics”), swiping left / right through the songs. In “Big lyrics” a tap on the text shows the whole song (on wide screens the “Whole song” button too); tap a section and you are back at it, large. On the leader’s live page and in the operator console a section tapped there moves live too. Before the start, “Big lyrics” on Home opens the first song large, and on the live page the programme’s rows open the song the same way.',
      },
      {
        for: ['live'],
        ro: 'Traducerea (puntea către Sanctuary Voice) rămâne doar la proprietar și la cine are dreptul „Proiector” (operatorul): tabul „Traducere” de pe pagina evenimentului, panoul de pe pagina live și sursa „Traducere · limbă” de pe proiector nu mai apar la lider și prezentator.',
        en: 'The translation (the bridge to Sanctuary Voice) stays with the owner and whoever has the “Projector” right (the operator): the “Translation” tab on the event page, the panel on the live page and the “Translation · language” projector source no longer show for the leader and the presenter.',
      },
      {
        for: 'all',
        ro: 'Pe Acasă, nota evenimentului (predica, îndemnul, anunțurile) se citește întreagă și cu litere mai mari; nu se mai taie după două rânduri.',
        en: 'On Home, the event’s note (the sermon, the exhortation, announcements) reads in full and larger; it is no longer cut after two lines.',
      },
      {
        for: 'all',
        ro: 'Pe pagina „Urmărește live”, fiecare alege singur pe telefonul lui cum urmărește: „Urmărește live” (telefonul merge cu live-ul) sau „Derulează liber” (telefonul nu sare; derulezi tu, cu bara „Live e la…” și „Mergi la live”). Alegerea rămâne pe telefon. Comutatorul „Echipa” de pe consola operatorului și de pe pagina liderului a dispărut: nimeni nu mai alege în locul echipei.',
        en: 'On the “Follow live” page, everyone chooses on their own phone how they follow: “Follow live” (the phone moves with live) or “Scroll freely” (the phone never jumps; you scroll, with the “Live is at…” bar and “Go to live”). The choice stays on the phone. The “Team” switch on the operator console and the leader page is gone: nobody chooses for the team any more.',
      },
      {
        for: 'all',
        ro: 'Când alegi o cântare pentru program („Adaugă o cântare”, la fel la propuneri și în consola operatorului) ai sub câmpul de căutare un filtru „Tema”: alegi o temă și lista arată doar cântările ei; căutarea merge în continuare înăuntrul temei.',
        en: 'When picking a song for a programme (“Add a song”, likewise for proposals and in the operator console) there is a “Theme” filter under the search field: pick a theme and the list shows only its songs; the search still works within the theme.',
      },
      {
        for: ['events'],
        ro: 'La „+ Eveniment nou” și „Planifică”, tema cântărilor la întâmplare se alege acum din butoane cu bifă și poți alege mai multe teme odată (de ex. Paști și Crăciun): cântările vin din oricare dintre ele. „Oricare” = toată biblioteca.',
        en: 'In “+ New event” and “Plan”, the theme of the random songs is now picked from check chips and you can pick several themes at once (e.g. Easter and Christmas): the songs come from any of them. “Any” = the whole library.',
      },
      {
        for: 'all',
        ro: 'Pe pagina cântării, „Cum se cântă” arată ordinea în care se cântă secțiunile (de ex. Strofa 1 · Refren · Strofa 2 · Refren). Cine poate edita cântarea o schimbă cu „Schimbă” și rămâne salvată în bibliotecă: orice eveniment nou o preia ca ordine implicită, deci cântările se pot pregăti dinainte. Ceilalți o văd cu „Vezi”.',
        en: 'On the song page, “How it is sung” shows the order in which the sections are sung (e.g. Verse 1 · Chorus · Verse 2 · Chorus). Whoever may edit the song changes it with “Change” and it stays in the library: every new event takes it as the default order, so songs can be prepared ahead. Everyone else sees it with “See”.',
      },
      {
        for: ['library', 'school'],
        ro: 'La o cântare nouă poți lipi tot textul o dată („Lipește toată cântarea o dată”, deasupra secțiunilor) și „Recunoaște secțiunile” îl împarte la rândurile goale: „Refren:”, „R:”, „Strofa 2”, „1.” sau „Bridge” la începutul unei strofe îi spun tipul, o strofă care se repetă devine refren, acordurile de deasupra versurilor se convertesc. Apoi verifici tipul fiecărei secțiuni și salvezi.',
        en: 'On a new song you can paste the whole text at once (“Paste the whole song at once”, above the sections) and “Recognise the sections” splits it at the blank lines: “Chorus:”, “R:”, “Verse 2”, “1.” or “Bridge” at the top of a stanza names its type, a repeated stanza becomes the chorus, chords above the words are converted. Then you check each section’s type and save.',
      },
      {
        for: 'all',
        ro: 'Cântările cu negativ se văd dintr-o privire: „🎧 negativ” (sau „🎧 negativ YouTube”) sub titlu, în bibliotecă, la alegerea cântărilor pentru program și în programul evenimentului.',
        en: 'Songs with a backing track show it at a glance: “🎧 backing track” (or “🎧 YouTube backing track”) under the title, in the library, when picking songs for a programme and in the event’s programme.',
      },
      {
        for: ['events'],
        ro: '„Planifică” are acum aceleași opțiuni ca „+ Eveniment nou”: ora se alege din listă (ora obișnuită e presetată), programul de pornire pentru toate zilele alese (10 cântări la întâmplare, din orice temă sau dintr-una anume; copia unui eveniment trecut, cu echipa lui; gol) și nota.',
        en: '“Plan” now has the same options as “+ New event”: the time from a list (the usual time preset), the starting programme for every chosen day (10 random songs from any or one theme; a copy of a past event, with its team; empty) and the note.',
      },
      {
        for: 'all',
        ro: 'Pe Acasă, în programul evenimentului, atingi o cântare și se deschide toată sub rând (în gama evenimentului); atingi o strofă și o vezi mare, iar de acolo glisezi stânga / dreapta prin strofe și prin cântările următoare; ✕ te aduce înapoi la card, unde poți deschide altă cântare. Cine schimbă gama pentru eveniment o face acum atingând eticheta gamei din dreapta.',
        en: 'On Home, in the event’s programme, tap a song and it opens in full under its row (in the event’s key); tap a section to see it big, then swipe left / right through the sections and on into the next songs; ✕ brings you back to the card, where another song can be opened. Those who change the key for the event now tap the key badge on the right.',
      },
      {
        for: ['live', 'screens', 'owner'],
        ro: 'Pornirea și încheierea evenimentului sunt ale operatorului (dreptul „Proiector”) și ale proprietarului. Liderul și prezentatorul nu mai au „Pornește live” / „Încheie”: de pe Acasă și de pe eveniment intră direct în pagina lor (versurile mari, pagina live), iar panoul proiectorului le apare doar când operatorul le dă controlul; până atunci ce mută ei vede doar echipa.',
        en: 'Starting and ending the event belong to the operator (the “Projector” right) and the owner. The leader and the presenter no longer have “Start live” / “End”: from Home and the event they go straight to their page (the big lyrics, the live page), and the projector panel shows for them only once the operator hands them the projector; until then what they move is seen by the team only.',
      },
      {
        for: 'all',
        ro: 'Pagina „Repetiție” a fost scoasă (butonul de pe Acasă și de pe pagina evenimentului, linkul). Programul se vede pe pagina evenimentului, fiecare cântare se deschide de acolo cu versuri și acorduri (și PDF), iar în timpul slujbei telefonul urmărește live. Linkurile vechi către repetiție duc la pagina evenimentului.',
        en: 'The “Rehearsal” page was removed (the button on Home and on the event page, the link). The programme is on the event page, each song opens from there with lyrics and chords (and a PDF), and during the service the phone follows live. Old rehearsal links land on the event page.',
      },
      {
        for: ['library', 'school', 'live', 'operator', 'owner'],
        ro: 'Negativ la cântări: pe pagina cântării, cei care o pot edita (biblioteca sau școala duminicală) încarcă un fișier audio (MP3, M4A, WAV, OGG, până la 20 MB) sau pun un link YouTube la „Negativ”; oricine deschide cântarea îl poate asculta. În consola operatorului, cântarea de pe proiector arată playerul „Negativ” și lista marchează cântările cu ♪, ca operatorul să-l pornească de pe dispozitivul lui, la pupitru.',
        en: 'Backing tracks on songs: on the song page, those who can edit it (the library or the Sunday school) upload an audio file (MP3, M4A, WAV, OGG, up to 20 MB) or set a YouTube link under “Backing track”; anyone opening the song can listen. In the operator console, the song on the projector shows the “Backing track” player and the list marks such songs with ♪, so the operator plays it from the desk.',
      },
      {
        for: ['school', 'events', 'live'],
        ro: 'Responsabilii școlii duminicale (dreptul „Școala duminicală”) pot pune cântările școlii în programul unui eveniment: pe pagina evenimentului, „+ Cântare de la școala duminicală” deschide biblioteca școlii, iar cântarea intră la sfârșitul programului cu nota „Școala duminicală”, vizibilă operatorului și echipei. Tot ei o pot scoate cu ✕; restul programului rămâne al liderului.',
        en: 'The Sunday school’s people (the “Sunday school” right) can put the school’s songs into an event’s programme: on the event page, “+ Sunday school song” opens the school library and the song joins the end of the programme marked “Școala duminicală”, seen by the operator and the team. They can take it out again with ✕; the rest of the programme stays the leader’s.',
      },
      {
        for: ['owner'],
        ro: '„Vezi aplicația ca” (Mai mult) are acum și rolurile create de tine (de exemplu „Școala duminicală”): vezi aplicația exact cum o vede o persoană cu acel rol — biblioteca, meniul, paginile și drepturile — iar bara de sus te aduce înapoi la proprietar.',
        en: '“View the app as” (More) now lists the roles you created too (“Sunday school”, for instance): you see the app exactly as a person with that role does — the library, the menu, the pages and the rights — and the bar at the top brings you back to owner.',
      },
      {
        for: ['library', 'school', 'owner'],
        ro: 'La importul din fișier (Bibliotecă → ⋯ → Importă) alegi în care bibliotecă intră cântările noi: Biserica sau Școala duminicală (presetată cea deschisă). Cântările care există deja rămân în biblioteca lor; rezumatul spune unde au intrat.',
        en: 'The file import (Library → ⋯ → Import) lets you choose which library the new songs go into: Church or Sunday school (preset to the one open). Songs that already exist stay in their library; the summary names where they went.',
      },
      {
        for: 'all',
        ro: 'Pe pagina cântării, butonul „Tipărește” face un PDF cu cântarea: titlul, gama, tematica și versurile așa cum le vezi (cu acorduri, sau doar textul dacă „Doar text” e pornit). Pe telefon se deschide meniul de partajare (Tipărește, Salvează în Fișiere, WhatsApp…), pe calculator se descarcă. Merge și în aplicația instalată și fără internet — de exemplu cântările școlii duminicale, ca să le învețe copiii și de pe foaie.',
        en: 'On the song page, the “Print” button makes a PDF of the song: the title, the key, the themes and the lyrics as shown (with chords, or the text alone when “Text only” is on). On a phone the share sheet opens (Print, Save to Files, WhatsApp…), on a computer it downloads. It works in the installed app and offline too — the Sunday school songs, for instance, so the children can learn them from paper.',
      },
      {
        for: ['library', 'school', 'owner'],
        ro: 'Biblioteca școlii duminicale: a doua bibliotecă, separată de a bisericii (comutatorul „Biblioteca: Biserica / Școala duminicală” sus în Bibliotecă; la editare alegi în care intră cântarea). Dreptul nou „Școala duminicală” (Echipa → Roluri) lasă responsabilii să adauge și să editeze doar acolo. La alegerea cântărilor pentru program apar ambele, cele ale școlii marcate.',
        en: 'The Sunday school library: a second library, apart from the church’s (the “Library: Church / Sunday school” switch at the top of the Library; when editing you choose which one the song goes into). The new “Sunday school” right (Team → Roles) lets its people add and edit there only. When picking songs for a programme both show, the school’s marked.',
      },
      {
        for: ['events'],
        ro: '„+ Eveniment nou” nu mai creează evenimentul pe loc: întâi completezi numele, data (din calendar), ora (din listă), programul de pornire (10 cântări la întâmplare, din orice temă sau dintr-una anume; copia unui eveniment trecut; gol) și o notă, apoi „Creează evenimentul” îl deschide gata pregătit.',
        en: '“+ New event” no longer creates the event at once: first you fill in the name, the date (from a calendar), the time (from a list), the starting programme (10 random songs from any or one theme; a copy of a past event; empty) and a note, then “Create the event” opens it ready.',
      },
      {
        for: ['leader', 'presenter', 'owner'],
        ro: 'Pagina live are o vedere „Compact” (comutatorul Vedere: Complet / Compact, sau „Listă” din versurile mari): doar programul, cu gama fiecărei cântări și o bifă verde pe cântările pe care proiectorul le-a arătat în proporție de peste 70 %. Ecranul telefonului rămâne aprins cât timp evenimentul e live.',
        en: 'The live page has a “Compact” view (the View switch: Full / Compact, or “List” from the big lyrics): only the programme, with each song’s key and a green tick on the songs the projector has shown more than 70 % of. The phone’s screen stays on while the event is live.',
      },
      {
        for: ['library', 'events'],
        ro: 'Tematica cântărilor: pe pagina cântării, „Tematică · Setează” deschide indexul tematic (A doua venire, Botez, Colinde, Laudă și închinare, Paște, Rugăciune…) din care alegi cu o atingere, plus orice temă scrisă de tine; temele vin automat și la importul de pe resursecrestine.ro („Tematica” de acolo). Pe pagina cântării temele sunt etichete; în bibliotecă ai filtrul „Tema”. La „Idei de cântări” și „10 cântări la întâmplare” alegi tema din care vin propunerile.',
        en: 'Song themes: on the song page, “Themes · Set” opens the thematic index (second coming, baptism, carols, praise and worship, Easter, prayer…) to pick from with one tap, plus any theme you write; themes also come in automatically with the resursecrestine.ro import (its “Tematica”). The song page shows them as chips; the library has a “Theme” filter. “Song ideas” and “10 random songs” take the theme the suggestions come from.',
      },
      {
        for: ['events'],
        ro: 'Șabloanele de evenimente au fost scoase (nu mai există tab-ul „Șabloane”, „Salvează ca șablon” și „Pornește de la șablonul”). Un eveniment nou pornește de la ziua și ora obișnuită din Setări și de la 10 cântări la întâmplare; „Detalii → Program de la” păstrează copia unui eveniment trecut.',
        en: 'Event templates were removed (no more “Templates” tab, “Save as template” or “Start from the template”). A new event starts from the usual day and time in Settings and ten random songs; “Details → Programme from” keeps the copy of a past event.',
      },
      {
        for: ['events'],
        ro: 'Cântări la întâmplare: un eveniment nou („+ Eveniment nou”) pornește cu 10 cântări alese la întâmplare din bibliotecă, fără cele cântate la ultimele 3 evenimente. În program, „+ Altele → 10 cântări la întâmplare” le adaugă oricând, iar „Idei de cântări” (sub bara de adăugare) îți arată 10 propuneri din care alegi una câte una.',
        en: 'Random songs: a new event (“+ New event”) starts with 10 songs drawn at random from the library, leaving out the ones sung at the last 3 events. In the programme, “+ More → 10 random songs” adds them any time, and “Song ideas” (under the add bar) shows 10 suggestions to pick from one by one.',
      },
      {
        for: 'all',
        ro: 'Mesajele explicative (de exemplu „Proiectorul e al tău” de pe consolă sau sfaturile cu taste) se pot închide cu ×: rămân închise pe dispozitivul tău. Le aduci înapoi din Profil, „Arată din nou mesajele închise”.',
        en: 'The explanatory messages (for example “The projector is yours” on the console or the keyboard tips) can be closed with ×: they stay closed on your device. Bring them back from Profile, “Show the closed messages again”.',
      },
      {
        for: ['library'],
        ro: 'Pe pagina unei cântări fără ton: „Detectează gama”. Gama se estimează din acordurile cântării (cea mai probabilă, încă două variante și cât de sigură e); alegi și confirmi înainte de salvare. O gamă deja setată nu se înlocuiește fără o a doua confirmare.',
        en: 'On the page of a song without a key: “Detect the key”. The key is estimated from the song’s chords (the most likely one, two more candidates and how sure it is); you choose and confirm before it is saved. A key already set is never replaced without a second confirmation.',
      },
      {
        for: ['library'],
        ro: 'Fără acorduri? Încarcă o înregistrare (mp3, m4a, wav) sau înregistrează 20 de secunde cu microfonul: analiza se face pe dispozitivul tău, înregistrarea nu pleacă nicăieri.',
        en: 'No chords? Upload a recording (mp3, m4a, wav) or record 20 seconds with the microphone: the analysis runs on your device, the recording goes nowhere.',
      },
      {
        for: ['library'],
        ro: 'În bibliotecă, meniul „⋯” are „Detectează gama la toate”: o listă cu toate cântările care au acorduri dar nu au ton, cu gama propusă de verificat și salvat în bloc.',
        en: 'In the library, the “⋯” menu has “Detect the key of all songs”: a list of every song with chords but no key, with the suggested key to check and save in one go.',
      },
    ],
  },
  {
    id: '2026-10-18',
    date: '2026-10-18',
    title: { ro: 'Gama pe proiector; mai mult loc pentru Program pe telefon', en: 'The key on the projector; more room for the Program on phones' },
    items: [
      {
        for: ['live', 'owner'],
        ro: 'Pe tabletă în peisaj (iPad), pagina live și consola operatorului au loc pentru toate butoanele: Programul și panoul „Proiector” în stânga, cântarea curentă în dreapta; de la lățimi mai mari, trei coloane ca pe calculator. Toate paginile au fost verificate la lățimile de iPad (portret și peisaj).',
        en: 'On a tablet in landscape (iPad), the live page and the operator console have room for all their buttons: the Program and the “Projector” panel on the left, the current song on the right; from wider screens, three columns as on a computer. Every page was checked at iPad widths (portrait and landscape).',
      },
      {
        for: 'all',
        ro: 'În versurile mari, rândul „Urmează: …” e mai mic și pe două rânduri: încape și primul vers al secțiunii următoare. Pe telefon, butoanele de jos sunt mai scunde.',
        en: 'In the big lyrics, the “Next: …” line is smaller and up to two rows: the first line of the next section fits. On the phone the bottom buttons are shorter.',
      },
      {
        for: 'all',
        ro: 'La repetiție, „Elementul 3 din 5” e acum un buton: deschide Programul și sari direct la orice cântare, nu doar una după alta. Mărimea textului se schimbă din A− / A+, sus în dreapta.',
        en: 'At the rehearsal, “Item 3 of 5” is now a button: it opens the Program and you jump straight to any song, not only one after another. The text size changes from A− / A+, top right.',
      },
      {
        for: ['live', 'owner'],
        ro: '„Acorduri” pe proiector: versurile de pe ecran cu acordurile deasupra cuvintelor, pornite / oprite din panoul „Proiector” (consolă și pagina live, lângă Gama; tasta C); Setările dau cu ce pornește un eveniment nou (oprite implicit). Fiecare din echipă are în continuare „Doar text” pe dispozitivul lui.',
        en: '“Chords” on the projector: the lyrics on the screen with the chords above the words, on / off from the “Projector” panel (the console and the live page, next to Key; key C); Settings give what a new event starts with (off by default). Everyone on the team still has “Text only” on their own device.',
      },
      {
        for: ['library', 'events', 'live'],
        ro: 'Căutarea pe resurse găsește și foile din secțiunea „Acorduri” a site-ului (marcate „Acorduri”, cu autorul): se importă direct ca o cântare cu acorduri; poți lipi și un link de acolo.',
        en: 'The resurse search also finds the sheets in the site’s “Acorduri” section (marked “Chords”, with the author): they import straight away as a song with chords; a link from there can be pasted too.',
      },
      {
        for: ['library', 'events', 'live'],
        ro: 'Importul de pe resursecrestine.ro aduce și acordurile: dacă textul cântării nu le are, se iau din foaia de acorduri de pe site care se potrivește cu versurile (automat, la „Importă”). În previzualizare alegi foaia (autor, tonalitate, cât din versuri acoperă) sau „Fără acorduri”.',
        en: 'The import from resursecrestine.ro brings the chords too: when the song’s text has none, they come from the site’s chord sheet that matches the lyrics (automatically, on “Import”). In the preview you pick the sheet (author, key, how much of the lyrics it covers) or “No chords”.',
      },
      {
        for: 'all',
        ro: 'Cardul de pe Acasă arată Programul cu tonalitatea fiecărei cântări în dreapta și echipa evenimentului: un cerc cu inițialele fiecăruia și un punct cu răspunsul (verde Vin, galben Poate, roșu Nu pot, gri fără răspuns).',
        en: 'The home card shows the Program with each song’s key on the right and the event’s team: a circle with everyone’s initials and a dot with their answer (green yes, yellow maybe, red no, grey no answer).',
      },
      {
        for: ['events'],
        ro: 'Pe cardul de pe Acasă atingi o cântare și alegi gama (C D E …): se transpune pentru acest eveniment, dintr-o atingere. La o cântare fără ton, același rând îi setează tonul în bibliotecă (cu „minor” pentru Lam, Mim …).',
        en: 'On the home card, tap a song and pick its key (C D E …): it is transposed for this event, in one tap. On a song with no key, the same row sets its key in the library (with “minor” for Am, Em …).',
      },
      {
        for: 'all',
        ro: 'Diagrame de acorduri: pe pagina cântării și la repetiție atingi un acord și vezi cum se cântă, pe chitară (poziția pe grif) sau pe pian (clapele), cu un comutator Chitară / Pian.',
        en: 'Chord diagrams: on the song page and at the rehearsal, tap a chord to see how it is played, on the guitar (the fret shape) or on the piano (the keys), with a Guitar / Piano switch.',
      },
      {
        for: 'all',
        ro: 'Pe pagina cântării: „Cântată ultima dată: …” și, deschis, lista evenimentelor la care a fost cântată.',
        en: 'On the song page: “Last sung: …” and, opened, the list of events it was sung at.',
      },
      {
        for: ['events'],
        ro: '„Notă pentru echipă” pe orice element din Program (verset, anunț, predică, rugăciune, video), nu doar pe cântări: ex. „intro la pian, refrenul de 2 ori”.',
        en: '“Note for the team” on any Program item (verse, announcement, sermon, prayer, video), not only songs: e.g. “piano intro, chorus twice”.',
      },
      {
        for: 'all',
        ro: 'Nota pentru echipă a elementului se vede la repetiție, pe telefon în timpul slujbei, pe pagina live și în consola operatorului. Niciodată pe proiector.',
        en: 'The item’s note for the team shows at the rehearsal, on the phone during the service, on the live page and in the operator console. Never on the projector.',
      },
      {
        for: ['live', 'owner'],
        ro: '„Gama” pe proiector: tonalitatea cântării, mică, într-un colț, doar pe primul ecran al fiecărei cântări. Se pornește, se mută și se mărește din panoul „Proiector” (consola operatorului și pagina live, lângă Ceas; tasta G); Setările dau cu ce pornește un eveniment nou (oprită implicit).',
        en: 'The “Key” on the projector: the song’s key, small, in a corner, only on the first screen of each song. Turned on, moved and sized from the “Projector” panel (the operator console and the live page, next to Clock; key G); Settings give what a new event starts with (off by default).',
      },
      {
        for: 'all',
        ro: 'Pe telefon, pagina evenimentului lasă Programului aproape tot ecranul: capul paginii e compact. Un eveniment numit după ziua lui („Duminica”) are ca titlu direct data („Duminică, 18 octombrie · 15:00”), fără să repete ziua; starea, numărul de elemente și nota stau pe un rând.',
        en: 'On the phone, the event page leaves almost the whole screen to the Program: a compact head. An event named after its day (“Sunday”) has the date as its title (“Sunday, 18 October · 15:00”), without saying the day twice; status, item count and the note share one row.',
      },
      {
        for: ['events'],
        ro: 'La editare: bara de adăugare e un singur rând: „+ Cântare”, „+ Verset” și „+ Altele” (meniu cu Video, Anunț, Predică, Rugăciune, Altceva); „Șterge evenimentul” stă în bara de jos, lângă „Salvează”.',
        en: 'When editing: the add bar is one row: “+ Song”, “+ Verse” and “+ More” (a menu with Video, Announcement, Sermon, Prayer, Other); “Delete event” sits in the bottom bar next to “Save”.',
      },
      {
        for: ['events', 'live'],
        ro: 'Un tip nou de element în Program: Rugăciune — doar cu „Cine” (persoana), care apare mare în Program și pe proiector. La Predică: titlul și „Cine”, pe proiector sub titlu.',
        en: 'A new item type in the Program: Prayer — just “Who” (the person), shown large in the Program and on the projector. A Sermon has its title and “Who”, under the title on the projector.',
      },
    ],
  },
  {
    id: '2026-10-16',
    date: '2026-10-16',
    title: { ro: 'Versuri editabile în timpul slujbei, invitații, planificator', en: 'Lyrics editable during the service, invitations, a planner' },
    items: [
      {
        for: ['live'],
        ro: '„✎ Versuri” la cântarea afișată (pagina live și consola): corectezi textul pe loc și alegi: doar pentru acest eveniment sau definitiv, în bibliotecă.',
        en: '“✎ Lyrics” on the song on screen (the live page and the console): fix the text right there and choose: for this event only, or for good, in the library.',
      },
      {
        for: ['schedule'],
        ro: '„Trimite invitația” la toată echipa, dintr-un singur buton; vezi cine a răspuns Vin / Poate / Nu pot.',
        en: '“Send the invitation” to the whole team with one button; see who answered Yes / Maybe / No.',
      },
      {
        for: 'all',
        ro: 'Răspunzi la invitație cu Vin / Poate / Nu pot, din aplicație (pop-up la deschidere) sau direct din email.',
        en: 'Answer an invitation with Yes / Maybe / No, in the app (a pop-up on opening) or straight from the email.',
      },
      {
        for: ['events'],
        ro: '„Planifică”: creezi mai multe evenimente deodată dintr-un calendar (ex. toate duminicile din lună), dintr-un șablon.',
        en: '“Plan”: create many events at once from a calendar (e.g. every Sunday of the month), from a template.',
      },
      {
        for: 'all',
        ro: 'Notificările, rearanjate: pe zile, mai compacte, cu repetările strânse într-un rând.',
        en: 'Notifications, rearranged: by day, more compact, repeats folded into one row.',
      },
      {
        for: 'all',
        ro: 'Pe telefon, fiecare alege pe cine urmărește: liderul / prezentatorul sau proiectorul. Liderul la fel, pe pagina live.',
        en: 'On the phone, everyone chooses whom to follow: the leader / presenter or the projector. The leader too, on the live page.',
      },
      {
        for: ['live'],
        ro: 'Când operatorul predă proiectorul, proiecția nu mai sare: cine primește controlul alege să continue de acolo sau de unde era.',
        en: 'When the operator hands over the projector, the projection no longer jumps: whoever receives it chooses to continue from there or from where they were.',
      },
      {
        for: 'all',
        ro: 'Nota evenimentului apare pe carduri.',
        en: 'The event note shows on the cards.',
      },
      {
        for: ['guides'],
        ro: 'Ghidurile pot fi scrise cu AI.',
        en: 'The Guides can be written with AI.',
      },
    ],
  },
];

// Whether an item is for this person: 'all', or one of their rights / their role.
function isFor(item, user) {
  if (item.for === 'all') return true;
  const perms = user && Array.isArray(user.perms) ? user.perms : [];
  const role = user ? user.role : null;
  return (Array.isArray(item.for) ? item.for : []).some((f) => f === role || perms.includes(f));
}

// What is new stays new for ten days: a release older than that is gone
// from "Mai mult → Ce e nou" (it stays in this file as history).
const KEEP_DAYS = 10;
const today = () => todayIn('Europe/Oslo');
function cutoffFor(day = today()) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - KEEP_DAYS);
  return d.toISOString().slice(0, 10);
}
const recent = (day) => { const cutoff = cutoffFor(day); return RELEASES.filter((r) => r.date >= cutoff); };

// The releases for this person in a language, newest first (at most `limit`, the last ten
// days): only the items for them, and no release with nothing for them. [{ id, date, title, items: [text] }]
function releasesFor(user, lang, limit = 10, day = today()) {
  const l = lang === 'en' ? 'en' : 'ro';
  return recent(day)
    .map((r) => ({ id: r.id, date: r.date, title: r.title[l], items: r.items.filter((it) => isFor(it, user)).map((it) => it[l]) }))
    .filter((r) => r.items.length)
    .slice(0, limit);
}

// The releases above `since` in the list (an id seen before; null: the newest one only; an
// unknown id: all), the last ten days.
function releasesSince(since, day = today()) {
  const list = recent(day);
  if (!since) return list.slice(0, 1);
  const seen = RELEASES.findIndex((r) => r.id === since);
  return seen < 0 ? list : list.filter((r) => RELEASES.indexOf(r) < seen);
}

module.exports = { RELEASES, KEEP_DAYS, cutoffFor, releasesFor, releasesSince, isFor, latest: () => (RELEASES[0] ? RELEASES[0].id : null) };
