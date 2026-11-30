# Sala Strategia

Sette giochi online con stanze private. La pagina iniziale permette di scegliere il gioco.

| Percorso | Gioco |
| --- | --- |
| `/` | Menu dei giochi |
| `/giochi/controluce` | Aste segrete e cinque pedine in fila |
| `/giochi/bastioni` | Duello con carte movimento ordinate in segreto |
| `/giochi/intrecci` | Calamite colorate e dimostrazione dei percorsi |
| `/giochi/equazioni` | Equazioni segrete con indizi colorati |
| `/giochi/atlante` | Memoria visiva con bandiere, in duello o in solitaria |
| `/giochi/riquadri` | Conteggio di rettangoli con una somma obiettivo |
| `/giochi/puzzle` | Gara di simmetria verticale da 2 a 8 giocatori |

I vecchi inviti a Controluce con `/?stanza=CODICE` vengono reindirizzati alla nuova pagina con lo stesso codice.

In **Pezzi del puzzle** chi crea la stanza avvia la gara quando ci sono almeno due giocatori. Tutti ricevono gli stessi tre set colorati, ciascuno composto da tre pezzi a orientamento fisso. Puoi affrontarli in qualsiasi ordine. Il server accetta qualsiasi composizione connessa lungo i bordi, senza sovrapposizioni e con simmetria verticale, inclusi eventuali fori. Vince il primo che completa i tre colori.

## Avvio in locale

Serve Node.js 24. Dalla cartella che contiene `package.json`:

```sh
npm ci
npm start
```

Apri http://localhost:3000, crea una stanza e apri il link di invito in una finestra in incognito o in un altro browser. Una volta online, puoi condividere il link con chiunque debba occupare il secondo posto. L’invito dà accesso al posto libero, quindi invialo solo a chi vuoi far giocare.

La partita si può riprendere ricaricando la scheda del giocatore. Per mantenere la postazione, lascia aperta la scheda fino a fine partita.

## Pubblicazione su GitHub e Render

1. Carica il contenuto di questa cartella nel repository GitHub. Puoi usare `Betting-Gomoku` se lo hai già collegato. `render.yaml` e `package.json` devono trovarsi alla radice del repository.
2. Se hai già un servizio Render collegato, usa quello. Per una nuova installazione, puoi creare un Blueprint e collegare il repository. Il file `render.yaml` configura un Web Service Node sul piano gratuito con `npm ci`, `npm start` e controllo di salute su `/health`.
3. Apri l’indirizzo `.onrender.com` assegnato da Render e crea una stanza. Per le partite usa tale indirizzo.

Il server usa la porta indicata da Render in `PORT` e tiene le stanze in memoria su una singola istanza. Un riavvio o un nuovo deploy cancella le partite attive. Le stanze inattive scadono dopo sei ore. Sul piano gratuito il servizio può entrare in sospensione e richiedere tempo per riattivarsi.

## Regole di Controluce

1. Il giocatore 1 inizia proponendo tre incroci liberi e consecutivi, in orizzontale, verticale o diagonale. Il ruolo di proponente si alterna a ogni round.
2. Si parte con 10 fiches a testa. Dal secondo round ciascuno riceve 10 fiches più la metà di quelle che ha avanzato nel round precedente, arrotondata per difetto. Per esempio, con 5 fiches avanzate si riparte da 12. Ognuno punta da 1 a 10 fiches per ogni incrocio, entro il proprio budget.
3. Per ogni incrocio il valore più alto conquista la posizione. In caso di parità, la posizione va a chi non ha proposto quel round. Il tabellone mostra le pedine assegnate. Gli importi delle puntate e i budget degli avversari restano privati.
4. Dopo aver assegnato tutte e tre le posizioni, si controlla se qualcuno ha una linea di esattamente cinque pedine consecutive del proprio colore, in orizzontale, verticale o diagonale. Una fila di sei o più non conta. Se entrambi completano una linea valida nello stesso round oppure non resta alcun gruppo valido di tre caselle libere, è pareggio.
5. Dopo la doppia conferma di reset il server svuota il tabellone, riparte dal giocatore 1 e scambia i colori nella stessa stanza.

## Regole di Bastioni

- La scacchiera ha 7 colonne e 5 righe. Ambra e Giada partono con un comandante, tre guardie e cinque carte ciascuno. Le carte direzionali sono specchiate per Giada.
- L’apertura del primo round è sorteggiata, poi si alterna. Chi apre ordina tutte le cinque carte. L’altro ne sceglie e ordina quattro per il primo ciclo. Dopo che entrambi confermano, si vedono le due carte attive. Il resto dell’ordine rimane sul server.
- Ogni carta permette di spostare un proprio pezzo su una delle destinazioni evidenziate. Un pezzo nemico sulla destinazione viene catturato. Se non ci sono mosse, la carta viene consumata e si passa il turno.
- Dopo l’ultima carta del proprio ciclo il giocatore riordina tutte e cinque le carte. Il rivale vede la nuova prima carta prima di muovere. Dopo 90 secondi senza conferma interviene l’ordine standard.
- Ci sono 90 secondi per la mossa. Se scadono, il rivale ha 30 secondi per scegliere una mossa legale con i pezzi di chi era di turno. Dopo la seconda scadenza il server esegue la prima mossa legale.
- La cattura del comandante avversario o l’arrivo del proprio comandante alla sua base vince il round. Al limite di 100 turni vince chi ha più pezzi, a parità chi ha mosso per secondo. Vince la partita chi conquista per primo due round. Il reset richiede la conferma di entrambi.

## Regole di Intrecci

- La sagoma cambia a ogni round. Ci sono forme compatte, fasce diagonali, corridoi, anelli concentrici con passaggi e sagome irregolari generate a ogni partita. Le sagome possono anche essere ruotate o specchiate. Alcuni tabelloni partono vuoti, altri con coppie o pedine singole già posizionate. I piazzamenti iniziali derivano da percorsi validi, che restano nascosti.
- La scorta condivisa parte sempre con dieci coppie da A a J. L’apertura è sorteggiata e richiede una sola pedina. Da quel momento si piazzano due pedine per turno, anche della stessa lettera. Sulla griglia ci possono essere al massimo due pedine per lettera, comprese quelle iniziali. Le pedine iniziali non consumano la scorta. Chi non conferma entro tre minuti perde il round.
- Prima di piazzare puoi dichiarare l’impossibilità subito dopo un turno avversario. Il rivale ha cinque minuti per dimostrare tutti i collegamenti. Se finiscono i piazzamenti disponibili, la prova tocca a chi ha giocato per ultimo.
- Ogni lettera presente deve avere un percorso comune ai suoi due estremi, con almeno quattro caselle intermedie per un totale di almeno sei. I passi sono orizzontali o verticali e restano dentro la sagoma. Nessuna casella può essere riutilizzata. Per una pedina singola, la casella finale del percorso diventa la seconda pedina.
- Puoi disegnare liberamente una bozza dentro la sagoma. Il server controlla la prova all’invio e puoi correggerla entro la scadenza. Una prova valida assegna il punto a chi l’ha presentata. Se scade il tempo o ti arrendi, il punto va al rivale. Chi perde sceglie chi apre il prossimo round. Vince chi raggiunge tre punti in un massimo di cinque round.

## Regole di Equazioni in codice

- Ogni nuova partita assegna a entrambi 9, 10 o 11 caselle. Avete cinque minuti per creare un’equazione corretta. I simboli ammessi sono 0–9, +, −, ×, ÷, = e ^. Serve un solo uguale, gli zeri iniziali e i segni consecutivi sono vietati, e dopo ^ si usa una sola cifra. Si applica la precedenza delle operazioni con divisioni esatte.
- Ogni tentativo dura al massimo cinque minuti e richiede solo il numero giusto di caselle e simboli ammessi. L’invio resta privato fino alla chiusura del turno. Il verde ha la precedenza sul giallo quando si contano i simboli ripetuti. Chi non invia un tentativo non riceve indizi.
- Chi indovina per primo vince. Due risposte esatte nello stesso turno producono un pareggio. Se manca una sola equazione iniziale alla scadenza, perde chi non l’ha inviata. Se mancano entrambe, è pareggio. Per ricominciare serve la conferma di entrambi.

## Regole di Atlante lampo

- Tre round, in duello o in allenamento individuale. Ogni round mostra dieci bandiere per un secondo ciascuna, per tre passaggi identici. Dopo cinque secondi di pausa si apre la griglia da 25 bandiere.
- Si possono selezionare fino a cinque bandiere in un minuto. Le selezioni vengono salvate mentre si gioca. La griglia inserisce quando possibile distrattori affini a una o più risposte corrette. Ogni bandiera riconosciuta vale un punto.
- Il catalogo comprende le 249 voci ISO 3166-1 e il Kosovo. Le immagini SVG provengono da [flag-icons](https://github.com/lipis/flag-icons), distribuito con licenza MIT come dipendenza npm. Render le serve dal sito durante il gioco.
- Dopo tre round vince chi ha accumulato più punti. A parità la partita si chiude in pareggio. In allenamento si ottiene un punteggio da zero a quindici.

## Regole di Somma a riquadri

- Conta tutti i rettangoli allineati alla griglia che raggiungono la somma obiettivo. Includi quadrati, strisce e singole caselle. Una casella vuota vale zero. Le sovrapposizioni fra rettangoli sono ammesse. Ogni coppia di confini si conta una sola volta.
- Ogni griglia dura cinque minuti. La prenotazione riserva la risposta a un giocatore per un massimo di dieci secondi, entro la scadenza del round. Risposte errate o mancanti escludono quel giocatore per il round. Il primo totale esatto vale un punto.
- In allenamento individuale l’obiettivo è segnare tre punti entro cinque griglie. Il timer e la revisione funzionano anche da soli.
- La revisione mostra i rettangoli validi uno per volta. La griglia successiva parte dopo 20 secondi, o prima se entrambi sono pronti. I segni che ciascuno traccia durante la partita sono privati.
- Vince il primo a tre punti. Dopo cinque round, se nessuno ha tre punti, vince il punteggio più alto e un punteggio pari dà pareggio.

## Aggiornare un servizio Render esistente

Estrai `sala-strategia-github.zip` in una nuova cartella. Su GitHub, vai alla radice del repository, apri **Add file → Upload files** e carica tutti i file estratti. Fai il commit sul branch già collegato a Render. Verifica alla radice la presenza di `server.js`, `bastioni-carte.js`, `controluce.html` e `sala.html`. Una cartella `public` di una versione precedente può restare nel repository. Se il deploy automatico è attivo partirà al commit. In alternativa, dal servizio seleziona **Manual Deploy → Deploy latest commit**. Il servizio conserva il suo indirizzo.

## Struttura

- `game.js` gestisce la proposta, le puntate, l’assegnazione delle posizioni, la vittoria e il reset.
- `bastioni.js` gestisce carte segrete, mosse, timer e punteggio del secondo gioco.
- `server.js` serve l’interfaccia, gestisce le stanze e assegna credenziali private per ciascuna postazione.
- I file HTML, CSS e JavaScript alla radice contengono l’interfaccia web, sincronizzata ogni secondo con il server.
