// # Ghost Server
// Handles the creation of an HTTP Server for Ghost
import createDebug from '@tryghost/debug';
import errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import logging from '@tryghost/logging';
import metrics from '@tryghost/metrics';
// @ts-expect-error This module lacks type definitions.
import notify from './notify';
import { errify } from '../shared/errify';
import { flushLogsAndMetrics } from '../shared/flush';
import moment from 'moment';
import stoppable from 'stoppable';
import type { Promisable } from 'type-fest';
import type * as express from 'express';
import * as http from 'node:http';
import type { Duplex } from 'node:stream';
import { promisify } from 'node:util';
import assert from 'node:assert';

type ServerConfig = {
  host: string;
  port: number;
  shutdownTimeout: number;
};

type StoppableHttpServer = http.Server & stoppable.WithStop;

/** Takes over the socket of an HTTP request that asked to change protocol, such as a WebSocket handshake. */
export type UpgradeHandler = (request: http.IncomingMessage, socket: Duplex, head: Buffer) => void;

/**
 * `shouldUpgradeCallback` is in every Node version Ghost supports (22.21 and 24.9
 * onwards) and not yet in the Node types Ghost builds against.
 */
type UpgradeChoiceOptions = http.ServerOptions & {
  shouldUpgradeCallback?: (request: http.IncomingMessage) => boolean;
};

/** A request path without its query string or a trailing slash. */
function upgradePath(url: string | undefined): string {
  const path = (url ?? '/').split('?')[0];
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

const debug = createDebug('server');

const messages = {
  ghostIsRunning: 'Ghost is running...',
  yourBlogIsAvailableOn: 'Your site is now available on {url}',
  ctrlCToShutDown: 'Ctrl+C to shut down',
  ghostIsRunningIn: 'Ghost is running in {env}...',
  listeningOn: 'Listening on: {host}:{port}',
  urlConfiguredAs: 'Url configured as: {url}',
  ghostIsShuttingDown: 'Ghost is shutting down',
  ghostHasShutdown: 'Ghost has shut down',
  yourBlogIsNowOffline: 'Your site is now offline',
  ghostWasRunningFor: 'Ghost was running for',
  addressInUse: {
    error: '(EADDRINUSE) Cannot start Ghost.',
    context: 'Port {port} is already in use by another program.',
    help: 'Is another Ghost instance already running?',
  },
  otherError: {
    error: '(Code: {errorNumber})',
    context: 'There was an error starting your server.',
    help: 'Please use the error code above to search for a solution.',
  },
};

/**
 * ## GhostServer
 */
export class GhostServer {
  private url: string;
  private env: string;
  private serverConfig: ServerConfig;

  rootApp: null | express.Application = null;
  private httpServer: null | StoppableHttpServer = null;
  private isShuttingDown = false;

  /** Tasks that should run before the server exits. */
  private cleanupTasks: Array<{ task: () => Promisable<unknown>; label: string }> = [];

  /** Tasks that should run at the very start of shutdown. */
  private preStopTasks: Array<{ task: () => void; label: string }> = [];

  /** Handlers for protocol upgrades, by request path. */
  private upgradeHandlers = new Map<string, UpgradeHandler>();

  constructor({
    url,
    env,
    serverConfig,
  }: Readonly<{
    url: string;
    env: string;
    serverConfig: ServerConfig;
  }>) {
    this.url = url;
    this.env = env;
    this.serverConfig = serverConfig;
  }

  /**
   * ## Public API methods
   *
   * ### Start
   * Starts the ghost server listening on the configured port.
   * Requires an express app to be passed in
   *
   * @param rootApp Required express app instance.
   * @return Resolves once Ghost has started
   */
  start(rootApp: express.Application): Promise<this> {
    debug('Starting...');
    this.rootApp = rootApp;

    const { host, port, shutdownTimeout } = this.serverConfig;

    return new Promise((resolve, reject) => {
      // What `rootApp.listen()` does, plus the say over which requests may change
      // protocol. A request with an `Upgrade` header for any path that has no handler
      // stays an ordinary request and goes to the app, as every such request did
      // before there were handlers.
      const options: UpgradeChoiceOptions = {
        shouldUpgradeCallback: (request) => this.upgradeHandlers.has(upgradePath(request.url)),
      };
      const httpServer = http.createServer(options, rootApp).listen(port, host);

      httpServer.on('upgrade', (request, socket, head) => {
        const handler = this.upgradeHandlers.get(upgradePath(request.url));
        if (!handler) {
          // the handler went away between the check above and this event
          socket.destroy();
          return;
        }
        handler(request, socket, head);
      });

      httpServer.on('error', (error) => {
        let ghostError;

        if ('code' in error && error.code === 'EADDRINUSE') {
          ghostError = new errors.InternalServerError({
            message: tpl(messages.addressInUse.error),
            context: tpl(messages.addressInUse.context, { port }),
            help: tpl(messages.addressInUse.help),
          });
        } else {
          ghostError = new errors.InternalServerError({
            message: tpl(messages.otherError.error, {
              errorNumber: 'errno' in error ? error.errno : 'unknown',
            }),
            context: tpl(messages.otherError.context),
            help: tpl(messages.otherError.help),
          });
        }

        debug('Notifying server started (error)');
        return notify.notifyServerStarted().finally(() => {
          reject(ghostError);
        });
      });

      httpServer.on('listening', () => {
        debug('...Started');
        this._logStartMessages();

        debug('Notifying server ready (success)');
        return notify.notifyServerStarted().finally(() => {
          resolve(this);
        });
      });

      this.httpServer = stoppable(httpServer, shutdownTimeout);

      // ensure that Ghost exits correctly on Ctrl+C and SIGTERM
      process
        .removeAllListeners('SIGINT')
        .on('SIGINT', () => this.shutdown())
        .removeAllListeners('SIGTERM')
        .on('SIGTERM', () => this.shutdown());
    });
  }

  /**
   * ### Shutdown
   * Stops the server, handles cleanup and exits the process = a full shutdown
   * Called on SIGINT or SIGTERM
   */
  async shutdown(code = 0) {
    // Prevent this function being run multiple times by checking whether we're
    // already shutting down
    if (this.isShuttingDown) {
      return;
    }

    try {
      this.isShuttingDown = true;
      logging.warn(tpl(messages.ghostIsShuttingDown));
      await this.stop();
      await flushLogsAndMetrics();
      process.exit(code);
    } catch (error) {
      logging.error(error);
      await flushLogsAndMetrics();
      process.exit(1);
    }
  }

  /**
   * ### Stop
   * Stops the server & handles cleanup, but does not exit the process
   * Used in tests for quick start/stop actions
   * Called by shutdown to handle server stop and cleanup before exiting
   * @returns Resolves once Ghost has stopped
   */
  async stop(): Promise<void> {
    try {
      // Signal "stop taking new work" before the HTTP server drain, so background
      // workers aren't still claiming tasks during it
      this._preStop();

      // If we never fully started, there's nothing to stop
      if (this.httpServer && this.httpServer.listening) {
        // Time how long it takes to close all in-flight requests
        const startTime = Date.now();

        // We stop the server first so that no new long running requests or processes can be started
        await this._stopServer();

        const shutdownDuration = Date.now() - startTime;
        if (shutdownDuration > 15000) {
          metrics.metric('long-shutdown', shutdownDuration);
        }
      }
      // Do all of the cleanup tasks
      await this._cleanup();
    } finally {
      // Wrap up
      this.httpServer = null;
      this._logStopMessages();
    }
  }

  /**
   * Add a task that should be called on shutdown
   */
  registerCleanupTask(task: () => Promise<unknown>, label?: string) {
    this.cleanupTasks.push({
      task,
      label: label || `cleanup task #${this.cleanupTasks.length + 1}`,
    });
  }

  /**
   * Add a task that runs at the very start of shutdown, before the HTTP server drain.
   * Synchronous on purpose: this is the shutdown critical path, so it's for cheap "stop
   * claiming new work" signals only. Draining belongs in a cleanup task.
   */
  registerPreStopTask(task: () => void, label?: string) {
    this.preStopTasks.push({
      task,
      label: label || `pre-stop task #${this.preStopTasks.length + 1}`,
    });
  }

  /**
   * Gives the WebSocket handshakes (or any other protocol upgrade) for one path to a
   * handler, which owns the socket from then on. Express never sees these requests,
   * so the handler does its own checks and answers refusals itself.
   *
   * The server's drain on shutdown waits for upgraded sockets like any other, so
   * whoever registers a handler also registers a pre-stop task that closes them.
   */
  onUpgrade(path: string, handler: UpgradeHandler) {
    this.upgradeHandlers.set(upgradePath(path), handler);
  }

  /**
   * ### Stop Server
   * Does the work of stopping the server using stoppable
   * This handles closing connections:
   * - New connections are rejected
   * - Idle connections are closed immediately
   * - Active connections are allowed to complete in-flight requests before being closed
   *
   * If server.shutdownTimeout is reached, requests are terminated in-flight
   */
  async _stopServer() {
    const { httpServer } = this;
    assert(httpServer, 'httpServer must be set before stopping server');
    const startTime = Date.now();
    try {
      return await promisify(httpServer.stop.bind(httpServer))();
    } finally {
      logging.info(`Shutdown: stopped HTTP server in ${Date.now() - startTime}ms`);
    }
  }

  /**
   * Best-effort: a throwing task must not skip the ones after it, nor the drain and
   * cleanup that follow.
   */
  _preStop() {
    for (const { task, label } of this.preStopTasks) {
      try {
        task();
      } catch (error) {
        logging.error(
          new errors.InternalServerError({
            err: errify(error),
            message: `Shutdown: ${label} failed`,
          }),
        );
      }
    }
  }

  /**
   * Runs cleanup tasks concurrently, timing each so a slow one is identifiable.
   * Every task runs to completion regardless of its siblings: a rejection escaping the
   * map would exit the process mid-drain and orphan email batches in `submitting`.
   */
  async _cleanup() {
    const failed: string[] = [];

    await Promise.all(
      this.cleanupTasks.map(async ({ task, label }) => {
        const startTime = Date.now();
        try {
          await task();
        } catch (error) {
          failed.push(label);
          logging.error(
            new errors.InternalServerError({
              err: errify(error),
              message: `Shutdown: ${label} failed`,
            }),
          );
        } finally {
          logging.info(`Shutdown: ${label} finished in ${Date.now() - startTime}ms`);
        }
      }),
    );

    // Surface a non-zero exit, but only once every task has settled
    if (failed.length > 0) {
      throw new errors.InternalServerError({
        message: `Shutdown: ${failed.length} cleanup task(s) failed: ${failed.join(', ')}`,
      });
    }
  }

  /**
   * Log Start Messages
   */
  _logStartMessages() {
    logging.info(tpl(messages.ghostIsRunningIn, { env: this.env }));

    if (this.env === 'production') {
      logging.info(tpl(messages.yourBlogIsAvailableOn, { url: this.url }));
    } else {
      logging.info(
        tpl(messages.listeningOn, {
          host: this.serverConfig.host,
          port: this.serverConfig.port,
        }),
      );
      logging.info(tpl(messages.urlConfiguredAs, { url: this.url }));
    }

    logging.info(tpl(messages.ctrlCToShutDown));
  }

  /**
   * Log Stop Messages
   */
  _logStopMessages() {
    logging.warn(tpl(messages.ghostHasShutdown));

    // Extra clear message for production mode
    if (this.env === 'production') {
      logging.warn(tpl(messages.yourBlogIsNowOffline));
    }

    // Always output uptime
    logging.warn(
      tpl(messages.ghostWasRunningFor),
      moment.duration(process.uptime(), 'seconds').humanize(),
    );
  }

  /**
   * Test-only utilty.
   */
  __testOnlyAddress() {
    const { httpServer } = this;
    const address = httpServer?.address();
    if (address && typeof address === 'object') {
      return address;
    }
    return null;
  }
}
