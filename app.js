  //var ambiente_processo = 'producao';
  var ambiente_processo = "desenvolvimento";

  var caminho_env = ambiente_processo === "producao" ? ".env" : ".env.dev";
  // Acima, temos o uso do operador ternário para definir o caminho do arquivo .env
  // A sintaxe do operador ternário é: condição ? valor_se_verdadeiro : valor_se_falso

  require("dotenv").config({ path: caminho_env });

  var express = require("express");
  var cors = require("cors");
  var path = require("path");
  var PORTA_APP = process.env.APP_PORT;
  var HOST_APP = process.env.APP_HOST;

  var app = express();

  var indexRouter = require("./src/routes/index");
  var usuarioRouter = require("./src/routes/usuarios");
  var aeroportoRouter = require("./src/routes/aeroportos");
  var servidoresRouter = require("./src/routes/servidores");
  var relatorioRouter = require("./src/routes/relatorios");
  var cargoRouter = require("./src/routes/cargos");
  var gerServidoresRouter = require("./src/routes/gerServidores");
  var incidenteRouter = require("./src/routes/incidentes");

  console.log("index:", typeof indexRouter);
  console.log("usuarios:", typeof usuarioRouter);
  console.log("aeroportos:", typeof aeroportoRouter);
  console.log("servidores:", typeof servidoresRouter);
  console.log("relatorios:", typeof relatorioRouter);
  console.log("cargos:", typeof cargoRouter);
  console.log("gerServidores:", typeof gerServidoresRouter);
  console.log("incidentes:", typeof incidenteRouter);

  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(express.static(path.join(__dirname, "Public")));

  app.use(cors());

  app.use("/", indexRouter);
  app.use("/usuarios", usuarioRouter);
  app.use("/aeroportos", aeroportoRouter);
  app.use("/relatorios", relatorioRouter);
  app.use("/servidores", servidoresRouter);
  app.use("/cargos", cargoRouter);
  app.use("/gerServidores", gerServidoresRouter);
  //app.use("/incidentes", incidenteRouter);

  app.listen(PORTA_APP, function () {
    console.log(`
      ##   ##  ######   #####             ####       ##     ######     ##              ##  ##    ####    ######  
      ##   ##  ##       ##  ##            ## ##     ####      ##      ####             ##  ##     ##         ##  
      ##   ##  ##       ##  ##            ##  ##   ##  ##     ##     ##  ##            ##  ##     ##        ##   
      ## # ##  ####     #####    ######   ##  ##   ######     ##     ######   ######   ##  ##     ##       ##    
      #######  ##       ##  ##            ##  ##   ##  ##     ##     ##  ##            ##  ##     ##      ##     
      ### ###  ##       ##  ##            ## ##    ##  ##     ##     ##  ##             ####      ##     ##      
      ##   ##  ######   #####             ####     ##  ##     ##     ##  ##              ##      ####    ######  
      \n\n\n                                                                                                 
      Servidor do seu site já está rodando! Acesse o caminho a seguir para visualizar .: http://${HOST_APP}:${PORTA_APP} :. \n\n
      Você está rodando sua aplicação em ambiente de .:${process.env.AMBIENTE_PROCESSO}:. \n\n
      \tSe .:desenvolvimento:. você está se conectando ao banco local. \n
      \tSe .:producao:. você está se conectando ao banco remoto. \n\n
      \t\tPara alterar o ambiente, comente ou descomente as linhas 1 ou 2 no arquivo 'app.js'\n\n`);
  });
