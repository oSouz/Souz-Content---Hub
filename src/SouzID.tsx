import {useEffect, useState, type FormEvent} from 'react';
import {Laptop, LockKeyhole, LogOut} from 'lucide-react';
import type {SouzIDCommand, SouzIDPayload, SouzIDState} from './types';

type Mode = 'signIn' | 'signUp' | 'confirm' | 'requestRecovery' | 'resetPassword';
const labels: Record<Mode, {title: string; action: string}> = {
  signIn: {title: 'Entre na sua conta', action: 'Entrar'},
  signUp: {title: 'Crie seu Souz ID', action: 'Enviar código de confirmação'},
  confirm: {title: 'Confirme seu e-mail', action: 'Confirmar e entrar'},
  requestRecovery: {title: 'Recupere sua senha', action: 'Enviar código de recuperação'},
  resetPassword: {title: 'Crie uma nova senha', action: 'Salvar nova senha'},
};
const nextMode: Partial<Record<Mode, Mode>> = {
  signUp: 'confirm', requestRecovery: 'resetPassword', resetPassword: 'signIn'
};
const dateFormat = new Intl.DateTimeFormat('pt-BR', {dateStyle: 'medium'});

export function SouzID() {
  const api = window.souzHub;
  const [account, setAccount] = useState<SouzIDState | null>(api ? null : {status: 'unavailable'});
  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [removing, setRemoving] = useState<string>();

  useEffect(() => {
    if (!api) return;
    let active = true;
    void api.souzID('status').then(state => {
      if (active) setAccount(state);
    }).catch(() => {
      if (active) setError('Não foi possível consultar o Souz ID. Tente novamente.');
    });
    return () => { active = false; };
  }, [api]);

  function switchTo(next: Mode) {
    setMode(next);
    setError('');
    setNotice('');
  }

  async function run(
    command: SouzIDCommand,
    payload?: SouzIDPayload,
    done?: (state: SouzIDState) => void,
  ) {
    if (!api || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const state = await api.souzID(command, payload);
      setAccount(state);
      done?.(state);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      setError(message.replace(/^Error invoking remote method '[^']+': Error: /, '')
        || 'Não foi possível concluir a operação.');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = data.get('password');
    const code = data.get('code');
    const payload: SouzIDPayload = {email};
    if (typeof password === 'string') payload.password = password;
    if (typeof code === 'string') payload.code = code;
    void run(mode, payload, () => {
      const next = nextMode[mode];
      if (next) switchTo(next);
      if (mode === 'resetPassword') setNotice('Senha alterada. Entre com a nova senha.');
    });
  }

  const needsCode = mode === 'confirm' || mode === 'resetPassword';
  const needsPassword = mode === 'signIn' || mode === 'signUp' || mode === 'resetPassword';
  const connected = account?.status === 'linked' || account?.status === 'unlinked';

  return <>
    <div className="page-heading">
      <h1>Souz ID</h1>
      <p>Gerencie sua conta e os computadores vinculados a ela.</p>
    </div>
    {error && <p className="auth-message auth-error" role="alert">{error}</p>}
    {notice && <p className="auth-message" role="status">{notice}</p>}
    {account?.status === 'unavailable' && <div className="settings-card auth-card">
      <div className="settings-title"><LockKeyhole size={24}/><h2>Souz ID indisponível</h2></div>
      <p>{api ? 'O serviço de contas ainda não está ativo nesta versão.' : 'Abra o aplicativo desktop para acessar sua conta.'}</p>
    </div>}
    {!account && <div className="settings-card auth-card">
      {error
        ? <button className="ghost outline" disabled={busy} onClick={() => void run('status')}>Tentar novamente</button>
        : <p role="status">Consultando sua sessão…</p>}
    </div>}
    {account?.status === 'signedOut' && <div className="settings-card auth-card">
      <div className="settings-title"><LockKeyhole size={24}/><h2>{labels[mode].title}</h2></div>
      {needsCode && <p>Confira sua caixa de entrada e digite o código recebido.</p>}
      <form key={mode} className="auth-form" onSubmit={submit}>
        <label>E-mail<input type="email" autoComplete="email" value={email} maxLength={254}
          onChange={event => setEmail(event.target.value)} required disabled={busy}/></label>
        {needsCode && <label>{mode === 'resetPassword' ? 'Código de recuperação' : 'Código de confirmação'}<input name="code" inputMode="numeric"
          autoComplete="one-time-code" pattern="[0-9]{6,10}" minLength={6} maxLength={10} required disabled={busy}/></label>}
        {needsPassword && <label>{mode === 'resetPassword' ? 'Nova senha' : 'Senha'}
          <input type="password" name="password" autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
            minLength={mode === 'signIn' ? undefined : 8} maxLength={72} required disabled={busy}/></label>}
        <button className="primary" disabled={busy} type="submit">{busy ? 'Aguarde…' : labels[mode].action}</button>
      </form>
      <div className="actions auth-actions">
        {mode === 'signIn' ? <>
          <button className="ghost" disabled={busy} onClick={() => switchTo('signUp')}>Criar conta</button>
          <button className="ghost" disabled={busy} onClick={() => switchTo('requestRecovery')}>Esqueci minha senha</button>
          <button className="ghost" disabled={busy} onClick={() => switchTo('confirm')}>Tenho um código</button>
        </> : <button className="ghost" disabled={busy} onClick={() => switchTo('signIn')}>Voltar para entrar</button>}
        {mode === 'requestRecovery' && <button className="ghost" disabled={busy}
          onClick={() => switchTo('resetPassword')}>Tenho um código de recuperação</button>}
        {needsCode && <button className="ghost" disabled={busy || !email.trim()} onClick={() => {
          void run(mode === 'confirm' ? 'resend' : 'requestRecovery', {email}, () => setNotice('Se o envio estiver disponível, você receberá um novo código.'));
        }}>Pedir outro código</button>}
      </div>
    </div>}
    {connected && <>
      <div className="settings-card auth-account">
        <div className="settings-title"><LockKeyhole size={24}/><div><h2>Sua conta</h2><p>{account.email}</p></div></div>
        <button className="ghost outline" disabled={busy} onClick={() => void run('signOut', undefined, () => switchTo('signIn'))}>
          <LogOut size={15}/> Sair
        </button>
      </div>
      <div className="settings-card">
        <div className="settings-title"><Laptop size={24}/><div><h2>Computadores vinculados</h2>
          <p>{account.devices.length} de 2 computadores vinculados</p></div></div>
        {account.status === 'unlinked' && <div className="auth-device-link">
          <p>{account.devices.length >= 2
            ? 'Remova um computador da lista para abrir espaço para este.'
            : 'Vincule este computador à sua conta.'}</p>
          <button className="primary" disabled={busy || account.devices.length >= 2}
            onClick={() => void run('linkDevice')}>Vincular este computador</button>
        </div>}
        {account.devices.length > 0 && <ul className="auth-devices">
          {account.devices.map(device => <li key={device.id}>
            <div><strong>{device.label}{device.current && <span> · Este computador</span>}</strong>
              <small>Vinculado em {dateFormat.format(new Date(device.linkedAt))}</small></div>
            {removing === device.id ? <div className="actions">
              <button className="ghost" disabled={busy} onClick={() => setRemoving(undefined)}>Cancelar</button>
              <button className="ghost outline" disabled={busy}
                onClick={() => void run('unlinkDevice', {deviceId: device.id}, () => setRemoving(undefined))}>Confirmar remoção</button>
            </div> : <button className="ghost outline" disabled={busy} onClick={() => setRemoving(device.id)}
              aria-label={'Remover ' + device.label}>Remover</button>}
          </li>)}
        </ul>}
        <div className="actions auth-actions">
          <button className="ghost outline" disabled={busy} onClick={() => void run('status')}>Atualizar lista</button>
        </div>
      </div>
    </>}
  </>;
}
