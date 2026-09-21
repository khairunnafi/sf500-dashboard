// Shared between MalaysiaDeviceMap.tsx (choropleth rendering) and
// AdminDevicePanel.tsx (state filter) so both agree on the same canonical
// state name for a given raw location/geo string.
export function normalizeStateName(raw: string): string {
  const lower = raw.toLowerCase().trim();
  const aliases: Record<string, string> = {
    penang:                              'pulau pinang',
    'p. pinang':                         'pulau pinang',
    'kuala lumpur':                      'w.p. kuala lumpur',
    'wilayah persekutuan kuala lumpur':  'w.p. kuala lumpur',
    'federal territory of kuala lumpur': 'w.p. kuala lumpur',
    kl:                                  'w.p. kuala lumpur',
    putrajaya:                           'w.p. putrajaya',
    'wilayah persekutuan putrajaya':     'w.p. putrajaya',
    labuan:                              'w.p. labuan',
    'wilayah persekutuan labuan':        'w.p. labuan',
    malacca:                             'melaka',
    'n. sembilan':                       'negeri sembilan',
  };
  return aliases[lower] ?? lower;
}
