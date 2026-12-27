"""Manda a Roci el resumen semanal de eventos de arquitectura, construcción e inmobiliario en CDMX.

Lee un JSON que escribe la rutina semanal (rama roci-eventos, eventos/AAAA-MM-DD.json), lo valida
y lo manda por SMTP de Gmail. El JSON viene de páginas web: se trata como datos, todo se escapa
y solo se aceptan enlaces https.

Uso:
  python scripts/roci_eventos_mail.py RUTA.json             # manda el mail
  python scripts/roci_eventos_mail.py RUTA.json --dry-run   # solo valida y muestra el texto

Variables de entorno para mandar: SMTP_USER, SMTP_PASSWORD (contraseña de aplicación), MAIL_TO.
"""

import argparse
import datetime as dt
import html
import json
import os
import re
import smtplib
import sys
from email.message import EmailMessage
from urllib.parse import urlparse

SECTORES = {
    "arquitectura": "Arquitectura y diseño",
    "construccion": "Construcción y obra",
    "inmobiliario": "Inmobiliario",
}
MAX_EVENTOS = 40
FECHA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
LIMITES = {"titulo": 200, "lugar": 200, "organiza": 150, "tipo": 60, "costo": 80, "descripcion": 400}


class DatosInvalidos(Exception):
    pass


def texto(ev, campo, obligatorio=False):
    valor = ev.get(campo, "")
    if not isinstance(valor, str):
        raise DatosInvalidos(f"'{campo}' tiene que ser texto")
    valor = " ".join(valor.split())  # sin saltos de línea ni espacios raros
    if obligatorio and not valor:
        raise DatosInvalidos(f"falta '{campo}'")
    if len(valor) > LIMITES[campo]:
        raise DatosInvalidos(f"'{campo}' es demasiado largo")
    return valor


def fecha(valor, campo):
    if not isinstance(valor, str) or not FECHA_RE.match(valor):
        raise DatosInvalidos(f"'{campo}' tiene que ser AAAA-MM-DD")
    try:
        return dt.date.fromisoformat(valor)
    except ValueError as e:
        raise DatosInvalidos(f"'{campo}' no es una fecha válida") from e


def url_segura(valor):
    if not isinstance(valor, str) or len(valor) > 500:
        raise DatosInvalidos("'url' falta o es demasiado larga")
    partes = urlparse(valor)
    if partes.scheme != "https" or not partes.netloc or any(c.isspace() for c in valor):
        raise DatosInvalidos(f"'url' tiene que ser https: {valor!r}")
    return valor


def validar(datos):
    if not isinstance(datos, dict) or not isinstance(datos.get("eventos"), list):
        raise DatosInvalidos("el JSON tiene que ser un objeto con una lista 'eventos'")
    semana = fecha(datos.get("semana"), "semana")
    crudos = datos["eventos"]
    if len(crudos) > MAX_EVENTOS:
        raise DatosInvalidos(f"más de {MAX_EVENTOS} eventos")
    eventos = []
    for i, ev in enumerate(crudos, 1):
        try:
            if not isinstance(ev, dict):
                raise DatosInvalidos("no es un objeto")
            sector = ev.get("sector")
            if sector not in SECTORES:
                raise DatosInvalidos(f"'sector' tiene que ser uno de {sorted(SECTORES)}")
            inicio = fecha(ev.get("fecha"), "fecha")
            fin = fecha(ev["fecha_fin"], "fecha_fin") if ev.get("fecha_fin") else None
            if fin and fin < inicio:
                raise DatosInvalidos("'fecha_fin' es anterior a 'fecha'")
            eventos.append({
                "sector": sector,
                "fecha": inicio,
                "fecha_fin": fin,
                "titulo": texto(ev, "titulo", obligatorio=True),
                "lugar": texto(ev, "lugar", obligatorio=True),
                "organiza": texto(ev, "organiza"),
                "tipo": texto(ev, "tipo"),
                "costo": texto(ev, "costo"),
                "descripcion": texto(ev, "descripcion"),
                "url": url_segura(ev.get("url")),
            })
        except DatosInvalidos as e:
            raise DatosInvalidos(f"evento {i}: {e}") from e
    eventos.sort(key=lambda e: (e["fecha"], e["titulo"]))
    return semana, eventos


MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]


def fmt_fecha(ev):
    def f(d):
        return f"{d.day} {MESES[d.month - 1]}"
    if ev["fecha_fin"] and ev["fecha_fin"] != ev["fecha"]:
        return f"{f(ev['fecha'])} al {f(ev['fecha_fin'])}"
    return f(ev["fecha"])


def detalles(ev):
    return [x for x in (ev["tipo"], ev["organiza"], ev["costo"]) if x]


def armar_texto(semana, eventos):
    lineas = [f"Eventos del sector en CDMX, semana del {semana.isoformat()}", ""]
    if not eventos:
        lineas.append("Esta semana no encontré eventos nuevos.")
    for clave, nombre in SECTORES.items():
        del_sector = [e for e in eventos if e["sector"] == clave]
        if not del_sector:
            continue
        lineas += [nombre.upper(), ""]
        for ev in del_sector:
            lineas.append(f"- {fmt_fecha(ev)}: {ev['titulo']}")
            lineas.append(f"  {ev['lugar']}")
            if detalles(ev):
                lineas.append(f"  {' · '.join(detalles(ev))}")
            if ev["descripcion"]:
                lineas.append(f"  {ev['descripcion']}")
            lineas.append(f"  {ev['url']}")
            lineas.append("")
    lineas.append("Confirmá fecha y lugar en el sitio del evento antes de ir o de pagar algo.")
    return "\n".join(lineas)


def armar_html(semana, eventos):
    e = html.escape
    partes = [
        '<div style="font-family:Arial,sans-serif;max-width:640px;color:#222">',
        f"<h2 style=\"margin:0 0 4px\">Eventos del sector en CDMX</h2>"
        f"<p style=\"margin:0 0 20px;color:#666\">Semana del {e(semana.isoformat())}</p>",
    ]
    if not eventos:
        partes.append("<p>Esta semana no encontré eventos nuevos.</p>")
    for clave, nombre in SECTORES.items():
        del_sector = [x for x in eventos if x["sector"] == clave]
        if not del_sector:
            continue
        partes.append(f'<h3 style="border-bottom:1px solid #ddd;padding-bottom:4px">{e(nombre)}</h3>')
        for ev in del_sector:
            partes.append('<div style="margin:0 0 16px">')
            partes.append(
                f'<div><b>{e(fmt_fecha(ev))}</b> · '
                f'<a href="{e(ev["url"], quote=True)}">{e(ev["titulo"])}</a></div>'
            )
            partes.append(f'<div style="color:#555">{e(ev["lugar"])}</div>')
            if detalles(ev):
                partes.append(f'<div style="color:#555">{e(" · ".join(detalles(ev)))}</div>')
            if ev["descripcion"]:
                partes.append(f"<div>{e(ev['descripcion'])}</div>")
            partes.append("</div>")
    partes.append(
        '<p style="color:#888;font-size:12px">Confirmá fecha y lugar en el sitio del evento '
        "antes de ir o de pagar algo.</p></div>"
    )
    return "\n".join(partes)


BIENVENIDA_ASUNTO = "Te armé un resumen semanal de eventos del sector"
BIENVENIDA = """Hola Roci!

Te armé algo que quizás te sirva: desde este lunes 28, todos los lunes temprano te va a llegar un mail con eventos de arquitectura, construcción e inmobiliario en CDMX y alrededores: expos, congresos, charlas, networking, talleres y cursos.

Cómo funciona:
- Cada lunes un asistente de IA busca en la web los eventos de las próximas 8 semanas (y las expos grandes con más anticipación) y verifica fecha y lugar en la página del evento.
- Te llegan agrupados por sector, con fecha, lugar, costo si se sabe y el link para registrarte.
- No se repiten de una semana a otra.
- Si alguna semana no encuentra nada, igual te llega un mail avisando.

Como lo arma una IA puede haber algún error, así que antes de ir o de pagar algo confirmá en el sitio del evento.

Si se te ocurre algo para mejorar (otros temas, zonas, tipos de eventos, que llegue otro día, lo que sea), respondé este mail y lo ajusto.

Abrazo,
Franco
"""


def enviar(asunto, texto_plano, html_cuerpo=None):
    msg = EmailMessage()
    msg["Subject"] = asunto
    msg["From"] = os.environ["SMTP_USER"]
    msg["To"] = os.environ["MAIL_TO"]
    msg.set_content(texto_plano)
    if html_cuerpo:
        msg.add_alternative(html_cuerpo, subtype="html")
    usuario = os.environ["SMTP_USER"].strip()
    # Google muestra la contraseña de aplicación en grupos con espacios; no forman parte de ella.
    clave = "".join(os.environ["SMTP_PASSWORD"].split())
    with smtplib.SMTP_SSL("smtp.gmail.com", 465) as s:
        try:
            s.login(usuario, clave)
        except (smtplib.SMTPException, OSError) as e:
            # Diagnóstico sin revelar la contraseña: solo su forma.
            forma = "16 letras, como una contraseña de aplicación" if re.fullmatch(r"[a-z]{16}", clave) else (
                f"{len(clave)} caracteres, no 16 letras minúsculas: no parece una contraseña de aplicación"
            )
            print(f"::error::Gmail rechazó el login ({type(e).__name__}). Usuario con @gmail.com: "
                  f"{usuario.endswith('@gmail.com')}. La contraseña guardada tiene {forma}.")
            raise
        s.send_message(msg)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("archivo", nargs="?")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--bienvenida", action="store_true", help="manda el mail de presentación")
    args = p.parse_args()

    if args.bienvenida:
        if args.dry_run:
            print(BIENVENIDA)
        else:
            enviar(BIENVENIDA_ASUNTO, BIENVENIDA)
            print("Mail de bienvenida enviado.")
        return 0
    if not args.archivo:
        p.error("falta el archivo JSON")

    with open(args.archivo, encoding="utf-8") as f:
        datos = json.load(f)
    try:
        semana, eventos = validar(datos)
    except DatosInvalidos as e:
        print(f"::error::JSON inválido: {e}")
        return 1

    cuerpo = armar_texto(semana, eventos)
    if args.dry_run:
        print(cuerpo)
        return 0

    enviar(
        f"Eventos del sector en CDMX: semana del {semana.isoformat()} ({len(eventos)})",
        cuerpo,
        armar_html(semana, eventos),
    )
    print(f"Mail enviado con {len(eventos)} eventos.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
