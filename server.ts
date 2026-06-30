import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { loadStateFromDB, saveStateToDB } from './src/db/queries.ts';

const app = express();
const server = createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = 3000;

// In-memory store
let appState = {
  isOpen: false,
  products: [] as any[],
  activeVisitors: 0,
  totalVisitors: 0,
  feedback: [] as any[],
  siteLogo: null as string | null,
  adminPasscode: '001'
};

async function loadStateFromDatabase() {
  try {
    const data = await loadStateFromDB();
    appState = { ...appState, ...data, activeVisitors: 0 };
    console.log('Loaded state from Postgres DB');
  } catch (error) {
    console.error('Error loading state from DB:', error);
  }
}

async function broadcastState() {
  // Update connected clients
  io.emit('stateUpdate', appState);
  
  // Persist to Postgres in background
  try {
    const dataToSave = { ...appState };
    await saveStateToDB(dataToSave);
  } catch (e) {
    console.error('Failed to save state to DB', e);
  }
}

io.on('connection', (socket) => {
  let isVisitor = false;
  
  // Send initial state
  socket.emit('stateUpdate', appState);


  socket.on('registerVisitor', () => {
    if (!isVisitor) {
      isVisitor = true;
      appState.activeVisitors++;
      appState.totalVisitors++; // increment total visits
      broadcastState();
    }
  });

  socket.on('unregisterVisitor', () => {
    if (isVisitor) {
      isVisitor = false;
      appState.activeVisitors = Math.max(0, appState.activeVisitors - 1);
      broadcastState();
    }
  });

  socket.on('disconnect', () => {
    if (isVisitor) {
      appState.activeVisitors = Math.max(0, appState.activeVisitors - 1);
      broadcastState();
    }
  });

  // Admin actions
  socket.on('toggleSite', (isOpen: boolean) => {
    appState.isOpen = isOpen;
    broadcastState();
  });

  socket.on('updateLogo', (logo: string | null) => {
    appState.siteLogo = logo;
    broadcastState();
  });

  socket.on('addProduct', (product: any) => {
    appState.products.push({ 
      ...product, 
      id: Math.random().toString(36).substring(7), 
      isOutofStock: false,
      thumbsUp: 0,
      thumbsDown: 0,
      visits: 0
    });
    broadcastState();
  });

  socket.on('toggleOutOfStock', (productId: string) => {
    const product = appState.products.find(p => p.id === productId);
    if (product) {
      product.isOutofStock = !product.isOutofStock;
      broadcastState();
    }
  });

  socket.on('deleteProduct', (productId: string) => {
    appState.products = appState.products.filter(p => p.id !== productId);
    broadcastState();
  });

  socket.on('submitFeedback', (feedback: any) => {
    appState.feedback.push({
      ...feedback,
      id: Math.random().toString(36).substring(7),
      timestamp: Date.now()
    });
    broadcastState();
  });

  // Visitor actions
  socket.on('addThumbsUp', (productId: string) => {
    const product = appState.products.find(p => p.id === productId);
    if (product) {
      product.thumbsUp++;
      broadcastState();
    }
  });

  socket.on('removeThumbsUp', (productId: string) => {
    const product = appState.products.find(p => p.id === productId);
    if (product && product.thumbsUp > 0) {
      product.thumbsUp--;
      broadcastState();
    }
  });

  socket.on('addThumbsDown', (productId: string) => {
    const product = appState.products.find(p => p.id === productId);
    if (product) {
      product.thumbsDown++;
      broadcastState();
    }
  });

  socket.on('removeThumbsDown', (productId: string) => {
    const product = appState.products.find(p => p.id === productId);
    if (product && product.thumbsDown > 0) {
      product.thumbsDown--;
      broadcastState();
    }
  });

  socket.on('visitProduct', (productId: string) => {
    const product = appState.products.find(p => p.id === productId);
    if (product) {
      product.visits++;
      broadcastState();
    }
  });

  // Admin reset actions
  socket.on('resetProductStats', (productId: string) => {
    const product = appState.products.find(p => p.id === productId);
    if (product) {
      product.thumbsUp = 0;
      product.thumbsDown = 0;
      product.visits = 0;
      broadcastState();
    }
  });

  socket.on('resetWebVisits', () => {
    appState.totalVisitors = 0;
    broadcastState();
  });

  socket.on('clearFeedback', () => {
    appState.feedback = [];
    broadcastState();
  });

  socket.on('updatePasscode', (newPasscode: string) => {
    appState.adminPasscode = newPasscode;
    broadcastState();
  });
});

async function startServer() {
  await loadStateFromDatabase();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
