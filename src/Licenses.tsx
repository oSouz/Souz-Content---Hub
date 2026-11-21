import {useEffect, useState} from 'react';
import {Laptop, ShieldCheck} from 'lucide-react';
import {catalog, type LicenseAction, type LicenseState} from './types';

const expirationDate = new Intl.DateTimeFormat('pt-BR', {dateStyle:'medium', timeStyle:'short'});
const statusLabel = {valid:'Disponível', expired:'Expirada', revoked:'Revogada'};

export function Licenses({openAccount}:{openAccount:()=>void}) {
  const api = window.souzHub;
  const [state, setState] = useState<LicenseState | null>(api ? null : {status:'unavailable'});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<{productId:string;deviceId:string}>();

  useEffect(() => {
    if (!api) return;
    let active = true;
    void api.licenses('licenses').then(next => {
      if (active) setState(next);
    }).catch(() => {
      if (active) setError('Não foi possível consultar suas licenças.');
    });
    return () => {active=false;};
  }, [api]);

  async function run(action:LicenseAction, payload?:{productId:string;deviceId?:string}) {
    if (!api || busy) return;
    setBusy(true);
    setError('');
    try {
      setState(await api.licenses(action,payload));
      setConfirmation(undefined);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : '';
      setError(detail.replace(/^Error invoking remote method '[^']+': Error: /, '')
        || 'Não foi possível concluir a operação.');
      try {
        setState(await api.licenses('licenses'));
      } catch {
        // Conserve a lista exibida quando o servidor estiver indisponível.
      }
    } finally {
      setBusy(false);
    }
  }

  const connected = state?.status === 'linked' || state?.status === 'unlinked';
  const current = connected ? state.devices.find(device => device.current) : undefined;
  return <>
    <div className="page-heading">
      <h1>Licenças</h1>
      <p>Ative os produtos liberados para sua conta e gerencie as vagas de cada licença.</p>
    </div>
    {error && <p className="auth-message auth-error" role="alert">{error}</p>}
    {!state && <div className="settings-card">
      {error ? <button className="ghost outline" disabled={busy} onClick={()=>void run('licenses')}>Tentar novamente</button>
        : <p role="status">Consultando suas licenças…</p>}
    </div>}
    {state?.status === 'unavailable' && <div className="settings-card">
      <div className="settings-title"><ShieldCheck size={23}/><h2>Serviço de licenças indisponível</h2></div>
    </div>}
    {state?.status === 'signedOut' && <div className="settings-card">
      <div className="settings-title"><ShieldCheck size={23}/><div><h2>Entre para ver suas licenças</h2>
        <p>Use a mesma conta Souz ID que recebeu as licenças.</p></div></div>
      <button className="primary auth-actions" onClick={openAccount}>Abrir Souz ID</button>
    </div>}
    {connected && <>
      {state.status === 'unlinked' && <div className="settings-card auth-account">
        <div className="settings-title"><Laptop size={23}/><div><h2>Computador sem vínculo</h2>
          <p>Vincule este computador no Souz ID para ativar produtos.</p></div></div>
        <button className="ghost outline" onClick={openAccount}>Gerenciar computadores</button>
      </div>}
      {state.licenses.length === 0 && <div className="settings-card">
        <div className="settings-title"><ShieldCheck size={23}/><div><h2>Nenhuma licença nesta conta</h2>
          <p>As licenças liberadas para seu Souz ID aparecerão aqui.</p></div></div>
      </div>}
      {state.licenses.map(license => {
        const name = catalog.find(product => product.id === license.productId)?.name ?? license.productId;
        const activeHere = current && license.deviceIds.includes(current.id);
        const full = license.deviceIds.length >= license.maxDevices;
        const status = activeHere && license.status === 'valid' ? 'Ativa neste computador' : statusLabel[license.status];
        return <section className="settings-card" key={license.productId}>
          <div className="auth-account">
            <div className="settings-title"><ShieldCheck size={23}/><div><h2>{name}</h2>
              <p>{status} · {license.deviceIds.length} de {license.maxDevices} vagas usadas</p></div></div>
            {current && !activeHere && license.status === 'valid' && <button className="primary"
              disabled={busy || full} onClick={()=>void run('activateLicense',{productId:license.productId})}>
              Ativar neste computador
            </button>}
          </div>
          {state.receiptsEnabled && activeHere && license.status === 'valid' && <div className="actions auth-actions">
            <button className="ghost outline" disabled={busy}
              onClick={()=>void run('issueReceipt',{productId:license.productId})}>
              {license.receiptExpiresAt ? 'Renovar acesso offline' : 'Preparar acesso offline'}
            </button>
            {license.receiptExpiresAt && <span className="status installed">Acesso offline até {expirationDate.format(new Date(license.receiptExpiresAt))}</span>}
          </div>}
          {license.expiresAt && <p className="auth-message">Validade até {expirationDate.format(new Date(license.expiresAt))}.</p>}
          {full && !activeHere && license.status === 'valid' && <p className="auth-message">Desative um computador para liberar uma vaga.</p>}
          {license.deviceIds.length > 0 && <ul className="auth-devices">
            {license.deviceIds.map(deviceId => {
              const device=state.devices.find(item=>item.id===deviceId);
              const confirming=confirmation?.productId===license.productId && confirmation.deviceId===deviceId;
              return <li key={deviceId}>
                <div><strong>{device?.label ?? 'Computador vinculado'}{device?.current && <span> · Este computador</span>}</strong></div>
                {confirming ? <div className="actions">
                  <button className="ghost" disabled={busy} onClick={()=>setConfirmation(undefined)}>Cancelar</button>
                  <button className="ghost outline" disabled={busy} onClick={()=>void run('deactivateLicense',{productId:license.productId,deviceId})}>Confirmar desativação</button>
                </div> : <button className="ghost outline" disabled={busy}
                  onClick={()=>setConfirmation({productId:license.productId,deviceId})}>Desativar</button>}
              </li>;
            })}
          </ul>}
        </section>;
      })}
      <button className="ghost outline" disabled={busy} onClick={()=>void run('licenses')}>Atualizar licenças</button>
    </>}
  </>;
}
