import { NextResponse } from 'next/server'
import { renderToBuffer } from '@react-pdf/renderer'
import { RapportPDF } from '@/lib/pdf/RapportPDF'
import React from 'react'
import { readFile } from 'fs/promises'
import path from 'path'
// pdfkit charge ses polices standard par un require dynamique, que Vercel ne suit pas
import 'pdfkit/standard-fonts/Helvetica'
import 'pdfkit/standard-fonts/HelveticaBold'
import 'pdfkit/standard-fonts/HelveticaOblique'
import 'pdfkit/standard-fonts/HelveticaBoldOblique'

/** POST /api/rapports/pdf — reçoit le rapport calculé par le client et génère la fiche PDF. */
export async function POST(req) {
  try {
    const { rapport } = await req.json()
    if (!rapport?.meta || !rapport?.synthese) return NextResponse.json({ error: 'Données manquantes' }, { status: 400 })
    const logo = await readFile(path.join(process.cwd(), 'public', 'logo-facture.png')).catch(() => null)
    const buffer = await renderToBuffer(React.createElement(RapportPDF, { rapport, logo }))
    return new Response(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="point-gestion-${rapport.meta.debut}-${rapport.meta.fin}.pdf"`,
        'Content-Length': buffer.length.toString(),
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    console.error('Rapport PDF error:', err)
    return NextResponse.json({ error: 'Erreur de génération PDF', detail: err.message }, { status: 500 })
  }
}
