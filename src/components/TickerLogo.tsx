import React, { useState, useEffect } from 'react';
import { cn } from '../lib/utils';

export const TICKER_DOMAINS: Record<string, string> = {
  AAPL: 'apple.com',
  MSFT: 'microsoft.com',
  GOOGL: 'google.com',
  AMZN: 'amazon.com',
  NVDA: 'nvidia.com',
  META: 'meta.com',
  TSLA: 'tesla.com',
  AMD: 'amd.com',
  PLTR: 'palantir.com',
  SOFI: 'sofi.com',
  ORCL: 'oracle.com',
  RKLB: 'rocketlabusa.com',
  O: 'realtyincome.com',
  VOO: 'vanguard.com',
  JEPQ: 'jpmorgan.com',
  TQQQ: 'proshares.com',
  INTC: 'intel.com',
  MELI: 'mercadolibre.com',
  BLK: 'blackrock.com',
  HOOD: 'robinhood.com',
  ASTS: 'ast-science.com',
  FLNC: 'fluenceenergy.com',
  PATH: 'uipath.com',
  UNH: 'unitedhealthgroup.com',
  BBAI: 'bigbear.ai',
  JMIA: 'jumia.com',
  OSCR: 'hioscar.com',
  VRT: 'vertiv.com',
  MRK: 'merck.com',
  LRCX: 'lamresearch.com',
  HIMS: 'forhims.com',
  ELV: 'elevancehealth.com',
  NNE: 'nano-nuclear.com',
  NOK: 'nokia.com',
  VST: 'vistraenergy.com',
  PL: 'planet.com',
  BMNR: 'biomarin.com',
  STRL: 'sterlingconstructionco.com',
  CLPT: 'clearpointneuro.com',
  APLD: 'applieddigital.com',
  AXON: 'axon.com',
  OSS: 'onestopsystems.com',
  TE: 'te.com',
  SIDU: 'sidusspace.com',
  TEM: 'tempus.com',
  TGLS: 'tecoglass.com',
  RDW: 'redwirespace.com',
  LEU: 'centrusenergy.com',
  EOSE: 'eose.com',
  ONDS: 'ondas.com',
  GEV: 'gevernova.com',
  RBRK: 'rubrik.com',
  CTM: 'castellanomining.com',
  RCAT: 'redcatdevices.com',
  TMDX: 'transmedics.com',
  NVTS: 'navitassemi.com',
};

export const TickerLogo = ({ ticker, className }: { ticker: string; className?: string }) => {
  const [sourceIndex, setSourceIndex] = useState(0);
  const cleanTicker = ticker?.trim().replace(/^\$/, '') || '';
  const domain = TICKER_DOMAINS[cleanTicker.toUpperCase()];

  useEffect(() => {
    setSourceIndex(0);
  }, [cleanTicker]);

  if (!cleanTicker || cleanTicker === '—') return null;

  const t = cleanTicker.toUpperCase();
  const sources = [
    domain ? `https://logo.clearbit.com/${domain}` : null,
    domain ? `https://www.google.com/s2/favicons?domain=${domain}&sz=128` : null,
    `https://financialmodelingprep.com/image-stock/${t}.png`,
    `https://financialmodelingprep.com/image-stock/${t}.jpg`,
    `https://assets.parqet.com/logos/symbol/${t}?format=png`,
  ].filter(Boolean) as string[];

  const colors = [
    'bg-blue-500', 'bg-rose-500', 'bg-emerald-500', 'bg-amber-500',
    'bg-purple-500', 'bg-pink-500', 'bg-indigo-500', 'bg-cyan-500',
    'bg-teal-500', 'bg-fuchsia-500', 'bg-violet-500', 'bg-orange-500',
  ];
  let hash = 0;
  for (let i = 0; i < cleanTicker.length; i++) {
    hash = cleanTicker.charCodeAt(i) + ((hash << 5) - hash);
  }
  const color = colors[Math.abs(hash) % colors.length];

  if (sourceIndex < sources.length) {
    return (
      <img
        src={sources[sourceIndex]}
        alt={cleanTicker}
        onError={() => setSourceIndex((prev) => prev + 1)}
        className={cn('rounded-full object-contain bg-white shrink-0 p-0.5', className)}
      />
    );
  }

  return (
    <div
      className={cn(
        `flex items-center justify-center rounded-full text-white font-bold tracking-tighter shrink-0 ${color}`,
        className
      )}
    >
      {cleanTicker.slice(0, 2).toUpperCase()}
    </div>
  );
};
