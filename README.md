# Orbit Files 1.0.0

Gerenciador de arquivos para Windows com interface Fluent/Glass, abas, favoritos, histórico, busca, pré-visualização, painel dividido, compactação ZIP e efeitos Acrylic/Mica.

> **Estado do pacote:** código-fonte completo preparado para build no Windows. O instalador `.exe`/`.msi` precisa ser gerado em um Windows com as ferramentas descritas abaixo. Este ambiente de criação não possui Rust/Cargo nem toolchain MSVC, então não foi possível compilar nem validar os recursos nativos no Windows nesta sessão.

## Recursos implementados

- Navegação real do sistema de arquivos, breadcrumbs e endereço por caminho.
- Abas, histórico de navegação, pastas frequentes, Favoritos e Recentes.
- Visualização em lista, detalhes e grade.
- Seleção múltipla, copiar, recortar, colar, mover, renomear, criar pasta/arquivo e excluir.
- Exclusão para a Lixeira do sistema e exclusão permanente com confirmação.
- Pesquisa recursiva na pasta atual (até 500 resultados por pesquisa).
- Pré-visualização de imagens, vídeos, áudio, PDF e arquivos de texto/código.
- Painel dividido para navegação e transferência entre duas pastas.
- Compactação de itens em ZIP e extração de ZIP com proteção contra Zip Slip.
- Unidades e espaço livre, pastas especiais do usuário e abertura/revelação no Explorador.
- Tema escuro/claro/automático, cor de destaque, densidade, transparência, desfoque e efeito Acrylic/Mica.
- Menu de contexto próprio, atalhos de teclado e integração opcional ao menu de contexto do Windows.

## Requisitos para compilar no Windows

1. Windows 10 1809+ ou Windows 11 (Acrylic funciona no Windows 10 1809+; Mica requer Windows 11).
2. Node.js LTS e npm.
3. Rust estável com o target `x86_64-pc-windows-msvc`.
4. Microsoft C++ Build Tools / Visual Studio Build Tools com **Desktop development with C++** e Windows SDK.
5. WebView2 Runtime (normalmente já vem instalado no Windows 11).

## Executar em modo desenvolvimento

Na pasta `OrbitFiles`:

```bat
npm install
npm run dev:desktop
```

## Gerar instaladores

Execute `build-windows.bat` ou rode:

```bat
npm install
npm run build:desktop
```

Os instaladores NSIS (`.exe`) e MSI serão gerados em:

```text
src-tauri\target\release\bundle\nsis\
src-tauri\target\release\bundle\msi\
```

## Menu de contexto do Windows (opcional)

Depois de compilar, abra PowerShell como usuário normal e execute:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\Add-ContextMenu.ps1 -ExePath "C:\caminho\para\Orbit Files.exe"
```

Isso adiciona **Abrir no Orbit Files** ao menu de contexto de pastas e do fundo de pastas. Para remover:

```powershell
.\scripts\Remove-ContextMenu.ps1
```

O registro é feito somente em `HKEY_CURRENT_USER`; não altera o Explorador como shell do Windows nem substitui associações globais. Essa opção é intencional: substituir o shell ou forçar o gerenciador padrão pode quebrar atalhos, atualizações e fluxos do sistema.

## Atalhos

| Atalho | Ação |
|---|---|
| `Ctrl + T` | Nova aba |
| `Ctrl + W` | Fechar aba (mantém pelo menos uma) |
| `Ctrl + L` | Focar endereço |
| `Ctrl + F` | Pesquisar na pasta atual |
| `Alt + ← / →` | Voltar / avançar |
| `F5` | Atualizar |
| `F2` | Renomear item selecionado |
| `Delete` | Enviar para a Lixeira |
| `Shift + Delete` | Excluir permanentemente |
| `Ctrl + C / X / V` | Copiar / recortar / colar dentro do Orbit |
| `Enter` | Abrir item selecionado |

## Observações de segurança e limitações atuais

- Operações destrutivas são executadas no backend Rust. A exclusão normal usa a Lixeira; a opção permanente é separada.
- A busca recursiva pode levar tempo em discos muito grandes e tem limite de 500 resultados por consulta.
- A prévia de vídeo/áudio/PDF depende dos formatos que o WebView2 consegue decodificar. Arquivos não suportados podem ser abertos no aplicativo padrão do Windows.
- A cópia/movimentação é sequencial nesta versão; não há fila paralela nem pausa/retomada.
- O aplicativo ainda não substitui o shell do Windows e não registra automaticamente todas as associações de pasta. O item opcional de menu de contexto é reversível.
- Antes de usar com dados importantes, faça um teste com pastas de amostra. A compilação e os testes de integração finais precisam ser feitos no Windows-alvo.

## Estrutura

```text
OrbitFiles/
├── index.html
├── src/
│   ├── main.js
│   └── styles.css
├── src-tauri/
│   ├── src/main.rs
│   ├── capabilities/default.json
│   ├── icons/icon.svg
│   ├── Cargo.toml
│   └── tauri.conf.json
├── scripts/
└── build-windows.bat
```

## Compilar sem instalar C++ no seu computador (GitHub Actions)

O projeto inclui `.github/workflows/build-windows.yml`. Ele compila o aplicativo em um runner Windows hospedado pelo GitHub, que já possui as ferramentas de compilação necessárias. Assim, você não precisa instalar Visual Studio Build Tools/MSVC localmente.

1. Crie um repositório no GitHub.
2. Envie o conteúdo desta pasta para a branch `main` (incluindo a pasta oculta `.github`).
3. Abra a aba **Actions** do repositório.
4. Selecione **Build Orbit Files for Windows** e clique em **Run workflow**. Um envio/atualização na branch `main` também inicia a compilação automaticamente.
5. Quando terminar, abra a execução mais recente e baixe o artefato **Orbit-Files-Windows-Installers** na seção **Artifacts**. Dentro dele estarão o instalador `.exe` (NSIS) e, se gerado, o `.msi`.

A compilação na nuvem evita o download dos componentes C++ no seu PC. O GitHub pode solicitar uma conta e um repositório; a disponibilidade e os limites de uso do Actions dependem da conta e das configurações do repositório. O primeiro build ainda precisa ser testado no Windows antes de considerar a versão final validada.
