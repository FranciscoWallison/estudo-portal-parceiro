import { useState } from 'react';

interface Props {
  tenantNome: string;
  corPrimaria: string;
  papeis: string[];
}

/** Ilha React: prova que a hidratação funciona e que as props chegam do servidor sem refetch. */
export default function PainelTenant({ tenantNome, corPrimaria, papeis }: Props) {
  const [cliques, setCliques] = useState(0);
  return (
    <section style={{ border: `2px solid ${corPrimaria}`, padding: '1rem', borderRadius: 8 }}>
      <p>
        Ilha React hidratada para <strong>{tenantNome}</strong> · papéis: {papeis.join(', ')}
      </p>
      <button type="button" data-testid="contador" onClick={() => setCliques((c) => c + 1)}>
        cliques: {cliques}
      </button>
    </section>
  );
}
