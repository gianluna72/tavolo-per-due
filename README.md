# Tavolo per Due

Web app di coppia per trovare ristoranti e bar sulla mappa, salvarli, votarli in due e vedere le statistiche.
Si installa sul telefono come un'app (iPhone e Android) ed è in italiano.

## Cosa fa
- **Mappa** con tutti i locali della zona, oppure solo i **salvati** o solo i **provati**. Ricerca per nome, tipo ("sushi", "pizzeria") o luogo ("Polignano").
- **Lista "Da provare"** con priorità, note e "consigliato da"; lista **Provati** ordinata per voto.
- **Voto separato 1–5** per ciascuno su cibo, servizio, atmosfera, qualità/prezzo, più "ci torneresti?". Il **voto di coppia** si calcola da solo. Se l'altro ha già votato, il suo voto si vede solo dopo aver votato anche tu (niente influenze).
- **Scheda locale**: le vostre foto e i vostri voti, voto e recensioni Google, link a TripAdvisor e TheFork, orari, indicazioni, telefono.
- **Prenota**: apre il locale su TheFork, Google Maps o OpenTable. I tavoli liberi si vedono lì: queste piattaforme non danno accesso alla disponibilità ad app esterne.
- **Filtri**: tipo, fascia di prezzo, aperto adesso o in una sera scelta, voto minimo.
- **Statistiche**: chi è più severo, dove siete meno d'accordo, classifica, voti per tipo di locale, città.

## Da dove arrivano i dati
- Mappa: OpenStreetMap (stile CARTO), gratis.
- Ricerca senza chiave Google: OpenStreetMap (Overpass), gratis ma senza voti, foto e prezzi.
- Con chiave Google (facoltativa): Google Places API (New) per voti, foto, recensioni, prezzi e orari. Google offre ogni mese una quota gratuita per ciascun tipo di richiesta: per l'uso di due persone di solito si resta dentro.
- Lista condivisa: Supabase (piano gratuito). Senza Supabase l'app funziona lo stesso, ma i dati restano sul singolo telefono.

## Messa in funzione
1. **Pubblicazione**: è un sito statico (index.html, app.js, styles.css…). Va bene GitHub Pages.
2. **Supabase**: crea un progetto gratuito su supabase.com, apri SQL Editor, incolla `supabase.sql` e premi Run.
   Copia Project URL e anon public key (Project Settings > API) in `config.js`.
   In Authentication > Providers > Email puoi disattivare "Confirm email" per entrare subito.
   Dopo che avete creato i vostri due account, disattiva "Allow new users to sign up" (Authentication > Settings): così nessun altro può entrare.
3. **Google (facoltativo)**: su console.cloud.google.com crea una chiave API, attiva "Places API (New)", limita la chiave al referrer del vostro sito e mettila in `config.js`.
4. Sul telefono: apri il sito, poi Condividi > "Aggiungi alla schermata Home" (iPhone) o ⋮ > "Installa app" (Android).
