# Eventos para Roci

Rama de datos, aparte de la web. La rutina semanal (lunes 8:00 ART) agrega acá
`eventos/AAAA-MM-DD.json` con los eventos de arquitectura, construcción e inmobiliario
en CDMX. El workflow `roci-eventos-mail.yml` de `main` lo manda por mail a las 9:00.

Formato:

```json
{
  "semana": "2026-12-28",
  "eventos": [
    {
      "sector": "arquitectura | construccion | inmobiliario",
      "fecha": "AAAA-MM-DD",
      "fecha_fin": "AAAA-MM-DD (opcional)",
      "titulo": "...",
      "lugar": "...",
      "organiza": "... (opcional)",
      "tipo": "Expo, charla, networking, curso... (opcional)",
      "costo": "... (opcional)",
      "descripcion": "una o dos frases (opcional)",
      "url": "https://..."
    }
  ]
}
```
