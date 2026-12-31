// The help in Settings: what the keys do, and what a user should know before relying on the app.
type Help = { shortcuts: [keys: string, what: string][]; notes: string[]; drafts: string; /** Only in the desktop app. */ houseStyle: string };
export const helpTexts: Record<'en' | 'nl', Help> = {
  nl: {
    shortcuts: [
      ['V B E F I L R O T C', 'Selecteren, penseel, gum, vullen, pipet, lijn, rechthoek, ellips, tekst, bijsnijden'],
      ['Shift', 'Lijn recht of schuin onder 45°, vierkant, cirkel; bij schalen blijft de verhouding gelijk'],
      ['[ en ]', 'Lijn dunner of dikker'],
      ['Ctrl + muiswiel', 'In- en uitzoomen'],
      ['Middelste muisknop', 'Slepen om te verschuiven; klik op een tabblad om het te sluiten'],
      ['Ctrl+A en Delete', 'Alles selecteren; de selectie verwijderen'],
      ['Ctrl+Z en Ctrl+Y', 'Ongedaan maken en opnieuw'],
      ['Ctrl+O en Ctrl+S', 'Openen en opslaan'],
      ['Ctrl+Enter', 'Tekst toepassen. Klik met Tekst op bestaande tekst om die te verbeteren'],
      ['F11 en Escape', 'Focusmodus aan of uit; afbreken'],
    ],
    notes: [
      'Trek met Selecteren aan een hoek, een zijde of het uiteinde van een lijn. Een object dat je kwijt bent, haal je terug via de lijst rechts.',
      'Ongedaan maken gaat per tabblad tot 40 stappen terug, zolang het venster open is.',
      'Een tekening is hooguit 4096 pixels per kant en ruim 8 miljoen pixels samen. Grotere afbeeldingen worden verkleind.',
      'Van animaties en bestanden met meer pagina’s opent alleen het eerste beeld.',
      'Voor PDF’s en meten op schaal is er Open PDF Studio.',
    ],
    drafts: 'Elk tabblad heeft een concept op dit apparaat. Wis je de browsergegevens, dan is dat weg: sla je werk op als bestand.',
    houseStyle: 'Huisstijl rechtsonder: haal de huisstijl van je bedrijf op met je OpenAEC-account, of kies de map met de brand.yaml. De kleuren staan dan bij Kleuren; Logo invoegen en Watermerk zetten het logo als los object in de tekening.',
  },
  en: {
    shortcuts: [
      ['V B E F I L R O T C', 'Select, brush, eraser, fill, color picker, line, rectangle, ellipse, text, crop'],
      ['Shift', 'Line straight or at 45°, square, circle; keeps the proportions when resizing'],
      ['[ and ]', 'Thinner or thicker line'],
      ['Ctrl + wheel', 'Zoom in and out'],
      ['Middle button', 'Drag to pan; click a tab to close it'],
      ['Ctrl+A and Delete', 'Select everything; delete the selection'],
      ['Ctrl+Z and Ctrl+Y', 'Undo and redo'],
      ['Ctrl+O and Ctrl+S', 'Open and save'],
      ['Ctrl+Enter', 'Apply text. Click existing text with Text to correct it'],
      ['F11 and Escape', 'Focus mode on or off; cancel'],
    ],
    notes: [
      'With Select, pull a corner, a side or the end of a line. An object you lost comes back from the list on the right.',
      'Undo goes back up to 40 steps in each tab, while the window is open.',
      'A drawing is at most 4096 pixels per side and just over 8 million pixels in total. Larger images are made smaller.',
      'Of animations and files with several pages only the first image opens.',
      'For PDFs and measuring to scale there is Open PDF Studio.',
    ],
    drafts: 'Every tab has a draft on this device. Clearing the browser data removes it: save your work to a file.',
    houseStyle: 'House style, bottom right: fetch the house style of your company with your OpenAEC account, or choose the folder with its brand.yaml. Its colors then appear under Colors; Insert logo and Watermark put the logo in the drawing as an object of its own.',
  },
};
