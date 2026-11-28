// Configurazione dell'app. Quello che scrivi qui vale per entrambi i telefoni.
// I valori si possono anche inserire dalla pagina "Profilo" (restano solo su quel telefono).
window.APP_CONFIG = {
  // Supabase (database condiviso in cloud). Project URL e "anon public key"
  // da Supabase > Project Settings > API. La anon key è pubblica per design:
  // i dati sono protetti dal login e dalle regole in supabase.sql.
  supabaseUrl: "https://lzzwrlowvazxvmmrsykl.supabase.co",
  supabaseAnonKey: "sb_publishable_y5csYBDPDyd12IZGSBNxEw_59G6CPUu",

  // Facoltativa: chiave Google Maps Platform con "Places API (New)" attiva.
  // Aggiunge voti, foto, recensioni, prezzi e orari di Google.
  // Limitala ai referrer HTTP del sito dove pubblichi l'app.
  googleApiKey: "AIzaSyDXvHb7G2hUfvbm8hgJdfZiEXqPsh0qCpY",

  persone: [
    { id: "lui", nome: "Gianluca", colore: "#1f4fd1" },
    { id: "lei", nome: "Alberta", colore: "#b8326a" }
  ],

  // Bari centro
  centro: [41.1253, 16.8667],
  zoom: 15
};
