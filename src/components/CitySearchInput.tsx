import { useState, useEffect, useRef, useCallback } from 'react';
import { Loader2, Search } from 'lucide-react';

interface GeoResult {
  id: number;
  name: string;
  admin1?: string;
  country?: string;
}

interface CitySearchInputProps {
  value: string;
  onChange: (value: string) => void;
  onSelect: (city: string, state: string, country: string) => void;
  placeholder?: string;
  className?: string;
}

export function CitySearchInput({
  value,
  onChange,
  onSelect,
  placeholder = 'Search city...',
  className = '',
}: CitySearchInputProps) {
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<GeoResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [noResults, setNoResults] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync when the parent loads saved data
  useEffect(() => {
    setQuery(value);
  }, [value]);

  // Close dropdown on outside click
  useEffect(() => {
    const handle = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, []);

  const search = useCallback(async (q: string) => {
    if (q.trim().length < 2) {
      setResults([]);
      setNoResults(false);
      setShowDropdown(false);
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=en&format=json`
      );
      const data = await res.json();
      const found: GeoResult[] = data.results ?? [];
      setResults(found);
      setNoResults(found.length === 0);
      setShowDropdown(true);
    } catch {
      setResults([]);
      setNoResults(false);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const q = e.target.value;
    setQuery(q);
    onChange(q);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => search(q), 350);
  };

  // Use mousedown (not click) so it fires before the input loses focus
  const handleSelect = (r: GeoResult) => {
    const city = r.name;
    const state = r.admin1 ?? '';
    const country = r.country ?? '';
    setQuery(city);
    setShowDropdown(false);
    setResults([]);
    setNoResults(false);
    onSelect(city, state, country);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') setShowDropdown(false);
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative">
        <input
          type="text"
          value={query}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onFocus={() => results.length > 0 && setShowDropdown(true)}
          placeholder={placeholder}
          className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 pr-9 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
        />
        <div className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
          {isLoading
            ? <Loader2 className="h-4 w-4 animate-spin" />
            : <Search className="h-4 w-4" />}
        </div>
      </div>

      {showDropdown && (
        <ul className="absolute z-50 mt-1 w-full rounded-md border border-slate-200 bg-white shadow-lg overflow-hidden">
          {noResults ? (
            <li className="px-3 py-2.5 text-sm text-slate-500 italic">
              No match — try a nearby city or the state capital.
            </li>
          ) : (
            results.map((r) => (
              <li
                key={r.id}
                onMouseDown={() => handleSelect(r)}
                className="cursor-pointer px-3 py-2.5 text-sm hover:bg-slate-50 border-b border-slate-100 last:border-0"
              >
                <span className="font-medium text-slate-900">{r.name}</span>
                {(r.admin1 || r.country) && (
                  <span className="text-slate-500 ml-1.5">
                    {[r.admin1, r.country].filter(Boolean).join(', ')}
                  </span>
                )}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
