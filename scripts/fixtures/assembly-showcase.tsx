import React from 'react';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AssemblyShowcase } from '../../src/components/AssemblyShowcase';

const listing = (id: string, title: string, daily: number) => ({
  _id: id, title, slug: id, active: true, itemType: 'camera-body', category: 'camera',
  pricing: { daily }, specs: { mount: 'E', coverage: 'ff' },
  inventoryFacts: { owned: true, reviewRequired: false },
  components: [{ inventoryUnitId: id, qty: 1 }],
});

function Fixture() {
  const params = new URLSearchParams(location.search);
  const [loading, setLoading] = useState(params.has('loading'));
  const [wirelessMicAvailable, setWirelessMicAvailable] = useState(false);
  const listings = loading || params.has('empty')
    ? []
    : [listing('camera-low', 'Sony A7 III body', 55), listing('camera-high', 'Sony FX3 body', 180)];
  if (params.has('comparison') && !loading) {
    listings.push(
      { ...listing('pl-camera', 'PL Cinema Camera with lens ready mount', 390), specs: { mount: 'PL', coverage: 'ff' } },
      { ...listing('zoom', 'Sony GM 24–70mm zoom lens', 35), itemType: 'lens', category: 'Lenses' },
      { ...listing('mic', 'RØDE Wireless Pro mic', 15), itemType: 'wireless-mic', category: 'Audio' },
    );
  }
  if (params.has('wireless-brief') && !loading) {
    listings.push(
      { ...listing('studio-light', 'Nanlite studio light', 20), itemType: 'light', category: 'Lighting' },
      { ...listing('recorder', 'Zoom H6 recorder', 5), itemType: 'recorder', category: 'Audio' },
    );
    if (wirelessMicAvailable) listings.push({ ...listing('mic', 'RØDE Wireless Pro mic', 15), itemType: 'wireless-mic', category: 'Audio' });
  }
  (window as any).__setAssemblyLoading = setLoading;
  (window as any).__setWirelessMicAvailable = setWirelessMicAvailable;
  return <AssemblyShowcase listings={listings as any} loading={loading} />;
}

createRoot(document.getElementById('root')!).render(<Fixture />);
