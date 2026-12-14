package me.aosa.connect.support;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

public final class TcpProxy implements AutoCloseable {

    private final ServerSocket serverSocket;
    private final String targetHost;
    private final int targetPort;
    private final List<Socket> sockets = new CopyOnWriteArrayList<>();
    private final Thread acceptor;
    private volatile boolean closed;

    private TcpProxy(ServerSocket serverSocket, String targetHost, int targetPort) {
        this.serverSocket = serverSocket;
        this.targetHost = targetHost;
        this.targetPort = targetPort;
        this.acceptor = Thread.ofVirtual().name("tcp-proxy-accept").start(this::acceptLoop);
    }

    public static TcpProxy start(String targetHost, int targetPort) throws IOException {
        return start(targetHost, targetPort, 0);
    }

    public static TcpProxy start(String targetHost, int targetPort, int listenPort) throws IOException {
        ServerSocket serverSocket = new ServerSocket();
        serverSocket.setReuseAddress(true);
        serverSocket.bind(new InetSocketAddress("127.0.0.1", listenPort));
        return new TcpProxy(serverSocket, targetHost, targetPort);
    }

    public int port() {
        return serverSocket.getLocalPort();
    }

    private void acceptLoop() {
        while (!closed) {
            try {
                Socket client = serverSocket.accept();
                sockets.add(client);
                Socket upstream = new Socket();
                sockets.add(upstream);
                try {
                    upstream.connect(new InetSocketAddress(targetHost, targetPort), 2000);
                } catch (IOException exception) {
                    closeQuietly(client, upstream);
                    continue;
                }
                Thread.ofVirtual().name("tcp-proxy-c2s").start(() -> pipe(client, upstream));
                Thread.ofVirtual().name("tcp-proxy-s2c").start(() -> pipe(upstream, client));
            } catch (IOException exception) {
                if (!closed) {
                    // The client side failed; keep accepting until the proxy is explicitly closed.
                    continue;
                }
            }
        }
    }

    private static void pipe(Socket from, Socket to) {
        try (InputStream input = from.getInputStream(); OutputStream output = to.getOutputStream()) {
            input.transferTo(output);
        } catch (IOException ignored) {
            // Connection closed; both sides are cleaned up below.
        } finally {
            closeQuietly(from, to);
        }
    }

    private static void closeQuietly(Socket... sockets) {
        for (Socket socket : sockets) {
            try {
                socket.close();
            } catch (IOException ignored) {
                // Best-effort cleanup.
            }
        }
    }

    @Override
    public void close() {
        closed = true;
        try {
            serverSocket.close();
        } catch (IOException ignored) {
            // Best-effort cleanup.
        }
        for (Socket socket : sockets) {
            closeQuietly(socket);
        }
        sockets.clear();
        try {
            acceptor.join(1000);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
    }
}
