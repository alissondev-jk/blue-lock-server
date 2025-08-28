// Cole este código no arquivo index.js do seu Replit

const express = require('express');
const http = require('http');
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*", // Permite conexões de qualquer origem
    methods: ["GET", "POST"]
  }
});

// --- Game Configuration (deve ser o mesmo do cliente) ---
const CANVAS_WIDTH = 1000;
const CANVAS_HEIGHT = 600;
const PLAYER_RADIUS = 15;
const BALL_RADIUS = 10;
const PLAYER_SPEED = 4;
const KICK_FORCE = 15;
const BALL_FRICTION = 0.985;
const GOAL_WIDTH = 150;
const WINNING_SCORE = 5;
const TACKLE_DURATION_FRAMES = 10;
const TACKLE_COOLDOWN_FRAMES = 60;
const TACKLE_RANGE = 20;

let waitingPlayer = null;
const gameRooms = {};

function createNewGameState() {
    return {
        player1: {
            x: CANVAS_WIDTH / 4, y: CANVAS_HEIGHT / 2, radius: PLAYER_RADIUS,
            lastDx: 1, lastDy: 0, dx: 0, dy: 0, isMoving: false,
            isTackling: false, tackleActiveTimer: 0, tackleCooldownTimer: 0,
        },
        player2: {
            x: (CANVAS_WIDTH / 4) * 3, y: CANVAS_HEIGHT / 2, radius: PLAYER_RADIUS,
            lastDx: -1, lastDy: 0, dx: 0, dy: 0, isMoving: false,
            isTackling: false, tackleActiveTimer: 0, tackleCooldownTimer: 0,
        },
        ball: {
            x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2, radius: BALL_RADIUS,
            dx: 0, dy: 0,
        },
        score: { player1: 0, player2: 0 },
        dribbler: null,
    };
}

io.on('connection', (socket) => {
    console.log('Um usuário conectou:', socket.id);

    if (waitingPlayer) {
        const roomName = `room-${socket.id}-${waitingPlayer.id}`;
        waitingPlayer.join(roomName);
        socket.join(roomName);
        gameRooms[roomName] = {
            player1SocketId: waitingPlayer.id,
            player2SocketId: socket.id,
            gameState: createNewGameState(),
            interval: null,
        };
        io.to(roomName).emit('gameStart');
        console.log(`Jogo iniciado na sala ${roomName} entre ${waitingPlayer.id} e ${socket.id}`);
        startGameLoop(roomName);
        waitingPlayer = null;
    } else {
        waitingPlayer = socket;
        console.log('Jogador esperando:', socket.id);
    }

    socket.on('playerInput', (input) => {
        const room = findRoomBySocketId(socket.id);
        if (!room) return;
        const playerKey = room.player1SocketId === socket.id ? 'player1' : 'player2';
        const player = room.gameState[playerKey];
        const isMoving = input.w || input.s || input.a || input.d;
        if(isMoving) {
            player.dy = 0; player.dx = 0;
            if (input.w) player.dy = -PLAYER_SPEED;
            if (input.s) player.dy = PLAYER_SPEED;
            if (input.a) player.dx = -PLAYER_SPEED;
            if (input.d) player.dx = PLAYER_SPEED;
            player.lastDx = player.dx; player.lastDy = player.dy;
        } else {
            player.dx = 0; player.dy = 0;
        }
        if (input.q && player.tackleCooldownTimer === 0 && room.gameState.dribbler !== playerKey) {
             player.isTackling = true;
             player.tackleActiveTimer = TACKLE_DURATION_FRAMES;
             player.tackleCooldownTimer = TACKLE_COOLDOWN_FRAMES;
        }
        if (player.isMoving && !isMoving && room.gameState.dribbler === playerKey) {
            shootBall(room.gameState, player);
        }
        player.isMoving = isMoving;
    });

    socket.on('disconnect', () => {
        console.log('Usuário desconectado:', socket.id);
        if (waitingPlayer && waitingPlayer.id === socket.id) {
            waitingPlayer = null;
        }
        const room = findRoomBySocketId(socket.id);
        if (room) {
            clearInterval(room.interval);
            delete gameRooms[Object.keys(gameRooms).find(name => gameRooms[name] === room)];
        }
    });
});

function findRoomBySocketId(socketId) {
    for (const roomName in gameRooms) {
        if (gameRooms[roomName].player1SocketId === socketId || gameRooms[roomName].player2SocketId === socketId) {
            return gameRooms[roomName];
        }
    }
    return null;
}

function startGameLoop(roomName) {
    const room = gameRooms[roomName];
    if (!room) return;
    room.interval = setInterval(() => {
        updateGameState(room.gameState, roomName);
        io.to(roomName).emit('gameState', room.gameState);
    }, 1000 / 60);
}

function updateGameState(state, roomName) {
    updatePlayerTimers(state.player1); updatePlayerTimers(state.player2);
    movePlayer(state.player1); movePlayer(state.player2);
    if (state.dribbler) {
        const p = state[state.dribbler];
        const magnitude = Math.sqrt(p.lastDx * p.lastDx + p.lastDy * p.lastDy);
        const dirX = magnitude > 0 ? p.lastDx / magnitude : (state.dribbler === 'player1' ? 1 : -1);
        const dirY = magnitude > 0 ? p.lastDy / magnitude : 0;
        const ballOffset = p.radius + state.ball.radius + 2;
        state.ball.x = p.x + dirX * ballOffset; state.ball.y = p.y + dirY * ballOffset;
        state.ball.dx = 0; state.ball.dy = 0;
    } else {
        state.ball.x += state.ball.dx; state.ball.y += state.ball.dy;
        state.ball.dx *= BALL_FRICTION; state.ball.dy *= BALL_FRICTION;
    }
    handleCollisions(state); checkGoal(state, roomName);
}
function updatePlayerTimers(player) {
    if (player.tackleCooldownTimer > 0) player.tackleCooldownTimer--;
    if (player.tackleActiveTimer > 0) player.tackleActiveTimer--;
    else player.isTackling = false;
};
function movePlayer(player) {
    player.x += player.dx; player.y += player.dy;
    if (player.x - player.radius < 0) player.x = player.radius;
    if (player.x + player.radius > CANVAS_WIDTH) player.x = CANVAS_WIDTH - player.radius;
    if (player.y - player.radius < 0) player.y = player.radius;
    if (player.y + player.radius > CANVAS_HEIGHT) player.y = CANVAS_HEIGHT - player.radius;
}
function shootBall(state, player) {
    const magnitude = Math.sqrt(player.lastDx * player.lastDx + player.lastDy * player.lastDy);
    if (magnitude > 0) {
        const dirX = player.lastDx / magnitude; const dirY = player.lastDy / magnitude;
        state.ball.dx = dirX * KICK_FORCE; state.ball.dy = dirY * KICK_FORCE;
    }
    state.dribbler = null;
}
const getDistance = (obj1, obj2) => Math.sqrt((obj2.x - obj1.x)**2 + (obj2.y - obj1.y)**2);
function handleCollisions(state) {
    if (state.ball.y - state.ball.radius < 0 || state.ball.y + state.ball.radius > CANVAS_HEIGHT) state.ball.dy *= -1;
    if (state.ball.x - state.ball.radius < 0 || state.ball.x + state.ball.radius > CANVAS_WIDTH) {
         const goalTop = (CANVAS_HEIGHT - GOAL_WIDTH) / 2; const goalBottom = (CANVAS_HEIGHT + GOAL_WIDTH) / 2;
         if (state.ball.y < goalTop || state.ball.y > goalBottom) state.ball.dx *= -1;
    }
    if (state.player1.isTackling && state.dribbler === 'player2' && getDistance(state.player1, state.player2) < state.player1.radius + state.player2.radius + TACKLE_RANGE) state.dribbler = 'player1';
    if (state.player2.isTackling && state.dribbler === 'player1' && getDistance(state.player1, state.player2) < state.player1.radius + state.player2.radius + TACKLE_RANGE) state.dribbler = 'player2';
    if (!state.dribbler) {
        if (getDistance(state.player1, state.ball) < state.player1.radius + state.ball.radius) state.dribbler = 'player1';
        else if (getDistance(state.player2, state.ball) < state.player2.radius + state.ball.radius) state.dribbler = 'player2';
    }
    const dist = getDistance(state.player1, state.player2); const minDistance = state.player1.radius + state.player2.radius;
    if (dist < minDistance) {
        const angle = Math.atan2(state.player2.y - state.player1.y, state.player2.x - state.player1.x);
        const overlap = (minDistance - dist) / 2;
        state.player1.x -= Math.cos(angle) * overlap; state.player1.y -= Math.sin(angle) * overlap;
        state.player2.x += Math.cos(angle) * overlap; state.player2.y += Math.sin(angle) * overlap;
    }
};
function checkGoal(state, roomName) {
    const goalTop = (CANVAS_HEIGHT - GOAL_WIDTH) / 2; const goalBottom = (CANVAS_HEIGHT + GOAL_WIDTH) / 2; let scorer = null;
    if (state.ball.y > goalTop && state.ball.y < goalBottom) {
         if (state.ball.x - state.ball.radius < 0) scorer = 'player2';
         else if (state.ball.x + state.ball.radius > CANVAS_WIDTH) scorer = 'player1';
    }
    if (scorer) handleGoal(state, scorer, roomName);
};
function handleGoal(state, scorer, roomName) {
    if (scorer === 'player1') state.score.player1++; else state.score.player2++;
    io.to(roomName).emit('goalScored');
    if (state.score.player1 >= WINNING_SCORE) {
        io.to(roomName).emit('gameOver', 'Player 1'); clearInterval(gameRooms[roomName].interval);
    } else if (state.score.player2 >= WINNING_SCORE) {
        io.to(roomName).emit('gameOver', 'Player 2'); clearInterval(gameRooms[roomName].interval);
    } else {
        resetPositions(state);
    }
}
function resetPositions(state) {
    state.player1.x = CANVAS_WIDTH / 4; state.player1.y = CANVAS_HEIGHT / 2;
    state.player2.x = (CANVAS_WIDTH / 4) * 3; state.player2.y = CANVAS_HEIGHT / 2;
    state.ball.x = CANVAS_WIDTH / 2; state.ball.y = CANVAS_HEIGHT / 2;
    state.ball.dx = 0; state.ball.dy = 0; state.dribbler = null;
}

const PORT = 3000;
server.listen(PORT, () => {
    console.log(`Servidor rodando na porta ${PORT}`);
});
