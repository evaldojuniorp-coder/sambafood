import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  ScrollView,
  Image,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { registrarDispositivo } from '../lib/dispositivo';
import { supabase } from '../lib/supabase';
import { avisar } from '../lib/avisar';
import { cores, espaco, raio, fonte, sombras } from '../lib/tema';
import AceiteTermos, { VERSAO_TERMOS } from '../components/AceiteTermos';

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets(); // Android 15+/SDK 54: tela vai até a borda (edge-to-edge)
  const [modoCadastro, setModoCadastro] = useState(false);
  const [carregando, setCarregando] = useState(false);

  // Campos do formulário
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [tipoConta, setTipoConta] = useState('cliente'); // 'cliente' ou 'lojista'

  // Recuperar senha: '' (fechado), 'email' (pede o e-mail), 'codigo' (código + nova senha)
  const [recuperar, setRecuperar] = useState('');
  const [codigo, setCodigo] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [aceitou, setAceitou] = useState(false);
  const [pendenteAceite, setPendenteAceite] = useState(null); // perfil que ainda não aceitou a versão atual

  useEffect(() => {
    verificarSessao();
  }, []);

  async function verificarSessao() {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) {
      redirecionarPorPerfil(session.user.id);
    }
  }

  async function redirecionarPorPerfil(userId) {
    let { data: perfil, error: erroPerfil } = await supabase
      .from('perfis')
      .select('tipo, termos_versao')
      .eq('id', userId)
      .single();
    if (erroPerfil) {
      // banco ainda sem a coluna do aceite (v44): segue só com o tipo
      ({ data: perfil } = await supabase.from('perfis').select('tipo').eq('id', userId).single());
      if (perfil) perfil.termos_versao = VERSAO_TERMOS;
    }

    if (perfil && perfil.termos_versao !== VERSAO_TERMOS) {
      if (aceitou) {
        await supabase.rpc('aceitar_termos', { p_versao: VERSAO_TERMOS });
      } else {
        setPendenteAceite({ userId });
        return;
      }
    }

    if (perfil?.tipo === 'admin') {
      router.replace('/admin');
    } else if (perfil?.tipo === 'lojista') {
      router.replace('/lojista');
    } else {
      router.replace('/cliente');
    }
  }

  async function handleEntrar() {
    if (!email.trim()) return avisar('Falta o e-mail', 'Digite o e-mail da sua conta.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return avisar('E-mail inválido', 'Confira se o e-mail está escrito certo (ex.: nome@gmail.com).');
    if (!senha) return avisar('Falta a senha', 'Digite sua senha.');
    if (!aceitou) return avisar('Aceite os termos', 'Marque que leu e aceita os Termos de Uso e a Política de Privacidade.');
    setCarregando(true);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password: senha,
    });
    setCarregando(false);

    if (error) {
      const msg = (error.message || '').toLowerCase();
      if (msg.includes('email not confirmed')) {
        avisar('Confirme seu e-mail', 'Abra o e-mail que enviamos e toque no link de confirmação antes de entrar.');
      } else if (msg.includes('invalid login credentials')) {
        avisar('E-mail ou senha errados', 'Confira o e-mail e a senha. Se esqueceu a senha, toque em "Esqueci minha senha".');
      } else if (msg.includes('fetch') || msg.includes('network')) {
        avisar('Sem conexão', 'Verifique sua internet e tente de novo.');
      } else {
        avisar('Não foi possível entrar', 'Tente de novo em alguns instantes.');
      }
    } else if (data.user) {
      redirecionarPorPerfil(data.user.id);
    }
  }

  async function handleCadastrar() {
    if (!nome || !telefone || !email || !senha) {
      avisar('Atenção', 'Preencha todos os campos para continuar.');
      return;
    }
    if (!aceitou) return avisar('Aceite os termos', 'Marque que leu e aceita os Termos de Uso e a Política de Privacidade.');
    setCarregando(true);

    // 1. Cria o usuário (o perfil é criado sozinho pelo banco com estes dados)
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password: senha,
      options: { data: { nome: nome.trim(), telefone: telefone.trim(), tipo: tipoConta, termos_versao: VERSAO_TERMOS } },
    });

    if (error) {
      setCarregando(false);
      const m = (error.message || '').toLowerCase();
      if (m.includes('already registered') || m.includes('already been registered')) return avisar('E-mail já cadastrado', 'Já existe uma conta com este e-mail. Toque em Entrar ou em "Esqueci minha senha".');
      if (m.includes('password')) return avisar('Senha fraca', 'Use uma senha com pelo menos 6 caracteres.');
      if (m.includes('email')) return avisar('E-mail inválido', 'Confira se o e-mail está escrito certo.');
      return avisar('Não foi possível criar a conta', 'Tente de novo em alguns instantes.');
    }

    // 2. Garante nome e telefone no perfil (se já houver sessão)
    if (data.session && data.user) {
      await supabase.from('perfis').upsert({ id: data.user.id, nome: nome.trim(), telefone: telefone.trim(), tipo: tipoConta }, { onConflict: 'id' });
      registrarDispositivo(); // antifraude do Indique um vizinho
      await supabase.rpc('aceitar_termos', { p_versao: VERSAO_TERMOS }).then(() => {}, () => {});
    }
    setCarregando(false);

    if (!data.session) {
      avisar('Confirme seu e-mail', 'Enviamos um link para o seu e-mail. Confirme e depois entre com e-mail e senha.');
      setModoCadastro(false);
      return;
    }
    avisar('Bem-vindo ao SambaFood!', 'Conta criada com sucesso.');
    redirecionarPorPerfil(data.user.id);
  }

  async function enviarCodigo() {
    if (!email) return avisar('Atenção', 'Digite o e-mail da sua conta.');
    setCarregando(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
    setCarregando(false);
    if (error) return avisar('Erro', 'Não foi possível enviar o código. Tente de novo em alguns minutos.');
    setRecuperar('codigo');
    avisar('Código enviado', 'Confira seu e-mail (e a caixa de spam) e digite o código aqui.');
  }

  async function trocarSenha() {
    if (!codigo || novaSenha.length < 6) {
      return avisar('Atenção', 'Digite o código e uma nova senha com pelo menos 6 caracteres.');
    }
    setCarregando(true);
    const { data, error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: codigo.trim(),
      type: 'recovery',
    });
    if (error) {
      setCarregando(false);
      return avisar('Código inválido', 'Confira o código ou peça um novo.');
    }
    const { error: erroSenha } = await supabase.auth.updateUser({ password: novaSenha });
    setCarregando(false);
    if (erroSenha) return avisar('Erro', erroSenha.message);
    setRecuperar('');
    setCodigo('');
    setNovaSenha('');
    avisar('Senha alterada!', 'Você já está conectado com a nova senha.');
    redirecionarPorPerfil(data.user.id);
  }

  if (recuperar) {
    return (
      <ScrollView contentContainerStyle={[styles.container, { paddingTop: espaco.xl + insets.top, paddingBottom: espaco.xl + insets.bottom }]}>
        <View style={styles.header}>
          <Image source={require('../assets/logo.png')} style={styles.logoImg} />
          <Text style={styles.logo}>SambaFood</Text>
        </View>
        <View style={styles.card}>
          <Text style={styles.tituloCard}>Recuperar Senha</Text>
          <TextInput
            style={styles.input}
            placeholder="Seu e-mail"
            autoCapitalize="none"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
            editable={recuperar === 'email'}
          />
          {recuperar === 'codigo' && (
            <>
              <TextInput
                style={styles.input}
                placeholder="Código recebido no e-mail"
                keyboardType="number-pad"
                value={codigo}
                onChangeText={setCodigo}
              />
              <TextInput
                style={styles.input}
                placeholder="Nova senha (mínimo 6 caracteres)"
                secureTextEntry
                value={novaSenha}
                onChangeText={setNovaSenha}
              />
            </>
          )}
          <TouchableOpacity
            style={styles.btnPrincipal}
            onPress={recuperar === 'email' ? enviarCodigo : trocarSenha}
            disabled={carregando}
          >
            {carregando ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text style={styles.txtBtnPrincipal}>
                {recuperar === 'email' ? 'Enviar código' : 'Salvar nova senha'}
              </Text>
            )}
          </TouchableOpacity>
          {recuperar === 'codigo' && (
            <TouchableOpacity style={styles.btnAlternar} onPress={enviarCodigo} disabled={carregando}>
              <Text style={styles.txtAlternar}>Não chegou? Enviar de novo</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.btnAlternar} onPress={() => setRecuperar('')}>
            <Text style={styles.txtAlternar}>Voltar para o login</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  async function confirmarAceite() {
    if (!aceitou) return avisar('Aceite os termos', 'Marque que leu e aceita para continuar.');
    setCarregando(true);
    const { error } = await supabase.rpc('aceitar_termos', { p_versao: VERSAO_TERMOS });
    setCarregando(false);
    if (error) return avisar('Não deu certo', 'Tente de novo em alguns instantes.');
    const id = pendenteAceite.userId;
    setPendenteAceite(null);
    redirecionarPorPerfil(id);
  }

  if (pendenteAceite) {
    return (
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24, paddingTop: insets.top + 24 }}>
        <Text style={{ fontSize: 22, fontWeight: 'bold', marginBottom: 8, color: '#222' }}>Antes de continuar</Text>
        <Text style={{ fontSize: 15, color: '#444', marginBottom: 8 }}>Para usar o SambaFood, leia e aceite os Termos de Uso e a Política de Privacidade.</Text>
        <AceiteTermos marcado={aceitou} onAlternar={() => setAceitou(!aceitou)} cor={cores.primaria || '#2E7D32'} />
        <TouchableOpacity style={styles.btnPrincipal} onPress={confirmarAceite} disabled={carregando}>
          {carregando ? <ActivityIndicator color="#FFF" /> : <Text style={styles.txtBtnPrincipal}>Continuar</Text>}
        </TouchableOpacity>
        <TouchableOpacity style={styles.btnAlternar} onPress={async () => { await supabase.auth.signOut(); setPendenteAceite(null); }}>
          <Text style={styles.txtAlternar}>Sair</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={[styles.container, { paddingTop: espaco.xl + insets.top, paddingBottom: espaco.xl + insets.bottom }]}>
      <View style={styles.header}>
        <Image source={require('../assets/logo.png')} style={styles.logoImg} />
          <Text style={styles.logo}>SambaFood</Text>
        <Text style={styles.subtitulo}>O delivery do nosso bairro</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.tituloCard}>
          {modoCadastro ? 'Criar Nova Conta' : 'Entrar na Conta'}
        </Text>

        {modoCadastro && (
          <>
            <TextInput
              style={styles.input}
              placeholder="Seu nome completo"
              value={nome}
              onChangeText={setNome}
            />
            <TextInput
              style={styles.input}
              placeholder="WhatsApp (ex: 21999999999)"
              keyboardType="phone-pad"
              value={telefone}
              onChangeText={setTelefone}
            />

            <Text style={styles.labelTipo}>Você quer usar o app como:</Text>
            <View style={styles.rowTipo}>
              <TouchableOpacity
                style={[styles.btnTipo, tipoConta === 'cliente' && styles.btnTipoAtivo]}
                onPress={() => setTipoConta('cliente')}
              >
                <Text style={[styles.txtTipo, tipoConta === 'cliente' && styles.txtTipoAtivo]}>
                  Cliente
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.btnTipo, tipoConta === 'lojista' && styles.btnTipoAtivo]}
                onPress={() => setTipoConta('lojista')}
              >
                <Text style={[styles.txtTipo, tipoConta === 'lojista' && styles.txtTipoAtivo]}>
                  Lojista
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        <TextInput
          style={styles.input}
          placeholder="Seu e-mail"
          autoCapitalize="none"
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
        />

        <TextInput
          style={styles.input}
          placeholder="Sua senha (mínimo 6 caracteres)"
          secureTextEntry
          value={senha}
          onChangeText={setSenha}
        />

        <AceiteTermos marcado={aceitou} onAlternar={() => setAceitou(!aceitou)} cor={cores.primaria || '#2E7D32'} />

        <TouchableOpacity
          style={styles.btnPrincipal}
          onPress={modoCadastro ? handleCadastrar : handleEntrar}
          disabled={carregando}
        >
          {carregando ? (
            <ActivityIndicator color="#FFF" />
          ) : (
            <Text style={styles.txtBtnPrincipal}>
              {modoCadastro ? 'Cadastrar e Entrar' : 'Entrar'}
            </Text>
          )}
        </TouchableOpacity>

        {!modoCadastro && (
          <TouchableOpacity style={styles.btnAlternar} onPress={() => setRecuperar('email')}>
            <Text style={styles.txtAlternar}>Esqueci minha senha</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.btnAlternar}
          onPress={() => setModoCadastro(!modoCadastro)}
        >
          <Text style={styles.txtAlternar}>
            {modoCadastro
              ? 'Já tem uma conta? Faça login'
              : 'Não tem conta? Cadastre-se grátis'}
          </Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: cores.fundo,
    justifyContent: 'center',
    padding: espaco.xl,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  header: {
    alignItems: 'center',
    marginBottom: espaco.xxl + 4,
  },
  logoImg: {
    width: 104,
    height: 104,
    borderRadius: raio.xl + 8,
    marginBottom: espaco.md,
    ...sombras.media,
  },
  logo: {
    fontSize: fonte.tamanho.titulo + 6,
    fontWeight: fonte.peso.extra,
    color: cores.primaria,
    letterSpacing: -0.8,
  },
  subtitulo: {
    fontSize: fonte.tamanho.base,
    color: cores.textoSuave,
    marginTop: espaco.xs,
    fontWeight: fonte.peso.medio,
  },
  card: {
    backgroundColor: cores.superficie,
    borderRadius: raio.xl,
    padding: espaco.xxl,
    borderWidth: 1,
    borderColor: cores.borda,
    ...sombras.media,
  },
  tituloCard: {
    fontSize: fonte.tamanho.xl + 2,
    fontWeight: fonte.peso.extra,
    color: cores.texto,
    marginBottom: espaco.xl,
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  input: {
    backgroundColor: cores.superficieAlt,
    borderRadius: raio.md,
    paddingVertical: espaco.lg - 1,
    paddingHorizontal: espaco.lg,
    marginBottom: espaco.md,
    fontSize: fonte.tamanho.base,
    color: cores.texto,
    borderWidth: 1,
    borderColor: cores.borda,
  },
  labelTipo: {
    fontSize: fonte.tamanho.md,
    fontWeight: fonte.peso.semi,
    color: cores.textoMedio,
    marginBottom: espaco.sm,
    marginTop: espaco.xs,
  },
  rowTipo: {
    flexDirection: 'row',
    gap: espaco.sm + 2,
    marginBottom: espaco.lg,
  },
  btnTipo: {
    flex: 1,
    paddingVertical: espaco.md + 2,
    borderRadius: raio.md,
    borderWidth: 1.5,
    borderColor: cores.borda,
    backgroundColor: cores.superficie,
    alignItems: 'center',
  },
  btnTipoAtivo: {
    backgroundColor: cores.primariaClara,
    borderColor: cores.primaria,
  },
  txtTipo: {
    fontWeight: fonte.peso.negrito,
    color: cores.textoMedio,
  },
  txtTipoAtivo: {
    color: cores.primaria,
  },
  btnPrincipal: {
    backgroundColor: cores.primaria,
    paddingVertical: espaco.lg,
    borderRadius: raio.pill,
    alignItems: 'center',
    marginTop: espaco.sm,
    ...sombras.suave,
  },
  txtBtnPrincipal: {
    color: cores.branco,
    fontSize: fonte.tamanho.base + 1,
    fontWeight: fonte.peso.extra,
  },
  btnAlternar: {
    marginTop: espaco.lg,
    alignItems: 'center',
    paddingVertical: espaco.xs,
  },
  txtAlternar: {
    color: cores.primaria,
    fontWeight: fonte.peso.semi,
  },
});
