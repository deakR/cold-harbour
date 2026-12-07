package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"time"

	"coldharbour/internal/api"
	"coldharbour/internal/migrate"
	"coldharbour/internal/queue"
	"coldharbour/internal/seal"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
)

func main() {
	dsn := os.Getenv("POSTGRES_DSN")
	if dsn == "" {
		log.Fatal("controlplane: POSTGRES_DSN is required")
	}
	if err := seal.RequireVault(); err != nil {
		log.Fatalf("controlplane: %v", err)
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		log.Fatalf("controlplane: postgres: %v", err)
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		log.Fatalf("controlplane: postgres: %v", err)
	}
	sqldb := stdlib.OpenDBFromPool(pool)
	defer sqldb.Close()
	if err := migrate.Up(sqldb); err != nil {
		log.Fatalf("controlplane: migrate: %v", err)
	}
	rdb := queue.NewRedisClient(queue.RedisAddr())
	defer rdb.Close()
	if err := rdb.Ping(ctx).Err(); err != nil {
		log.Fatalf("controlplane: redis: %v", err)
	}
	keys := seal.KeyStoreDB(sqldb)
	srv := api.New(pool, rdb, keys, queue.UseRedis(rdb), []string{"redact", "mask"})
	srv.SetWSOrigins(api.ParseWSOrigins(os.Getenv("WS_ORIGIN_PATTERNS")))
	if err := srv.StartEvents(ctx); err != nil {
		log.Fatalf("controlplane: events: %v", err)
	}
	addr := os.Getenv("PORT")
	if addr == "" {
		addr = "8080"
	}
	if addr[0] != ':' {
		addr = ":" + addr
	}
	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Fatal(httpServer.ListenAndServe())
}
