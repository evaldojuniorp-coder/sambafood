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
import { supabase } from '../lib/supabase';
import { avisar } from '../lib/avisar';

export default function LoginScreen() {
  const router = useRouter();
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
    const { data: perfil } = await supabase
      .from('perfis')
      .select('tipo')
      .eq('id', userId)
      .single();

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
    setCarregando(true);

    // 1. Cria o usuário (o perfil é criado sozinho pelo banco com estes dados)
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password: senha,
      options: { data: { nome: nome.trim(), telefone: telefone.trim(), tipo: tipoConta } },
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
      <ScrollView contentContainerStyle={styles.container}>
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

  return (
    <ScrollView contentContainerStyle={styles.container}>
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
                  🛒 Cliente
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.btnTipo, tipoConta === 'lojista' && styles.btnTipoAtivo]}
                onPress={() => setTipoConta('lojista')}
              >
                <Text style={[styles.txtTipo, tipoConta === 'lojista' && styles.txtTipoAtivo]}>
                  🏪 Lojista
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
    backgroundColor: '#F7F7F7',
    justifyContent: 'center',
    padding: 20,
  },
  header: {
    alignItems: 'center',
    marginBottom: 30,
  },
  logoImg: {
    width: 110,
    height: 110,
    borderRadius: 24,
    marginBottom: 8,
  },
  logo: {
    fontSize: 36,
    fontWeight: 'bold',
    color: '#EA1D2C',
  },
  subtitulo: {
    fontSize: 16,
    color: '#666',
    marginTop: 4,
  },
  card: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    padding: 20,
    elevation: 3,
  },
  tituloCard: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 16,
    textAlign: 'center',
  },
  input: {
    backgroundColor: '#F2F2F2',
    borderRadius: 10,
    padding: 14,
    marginBottom: 12,
    fontSize: 15,
  },
  labelTipo: {
    fontSize: 14,
    fontWeight: '600',
    color: '#444',
    marginBottom: 8,
  },
  rowTipo: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  btnTipo: {
    flex: 1,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#DDD',
    alignItems: 'center',
  },
  btnTipoAtivo: {
    backgroundColor: '#EA1D2C',
    borderColor: '#EA1D2C',
  },
  txtTipo: {
    fontWeight: 'bold',
    color: '#555',
  },
  txtTipoAtivo: {
    color: '#FFF',
  },
  btnPrincipal: {
    backgroundColor: '#EA1D2C',
    padding: 16,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 6,
  },
  txtBtnPrincipal: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: 'bold',
  },
  btnAlternar: {
    marginTop: 16,
    alignItems: 'center',
  },
  txtAlternar: {
    color: '#EA1D2C',
    fontWeight: '600',
  },
});
