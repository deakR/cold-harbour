package main

import (
	"context"
	"fmt"
	"log"
	"os"

	"coldharbour/internal/journal"
	"coldharbour/internal/mask"
	"coldharbour/internal/policy"
	"coldharbour/internal/policystore"
	"coldharbour/internal/queue"
	"coldharbour/internal/redact"
	"coldharbour/internal/runner"
	"coldharbour/internal/seal"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
)

func main() {
	cfg, err := queue.LoadWorkerConfig()
	if err != nil {
		log.Fatalf("worker: load config: %v", err)
	}
	if err := seal.RequireVault(); err != nil {
		log.Fatalf("worker: %v", err)
	}
	dsn := os.Getenv("POSTGRES_DSN")
	if dsn == "" {
		log.Fatal("worker: POSTGRES_DSN is required")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		log.Fatalf("worker: postgres: %v", err)
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		log.Fatalf("worker: postgres: %v", err)
	}
	db := stdlib.OpenDBFromPool(pool)
	defer db.Close()
	store := journal.JournalDB(db)
	keys := seal.KeyStoreDB(db)
	receipts := seal.ReceiptStoreDB(db)
	priv, err := seal.LoadSigningKey()
	if err != nil {
		log.Fatalf("worker: load signing key: %v", err)
	}
	reg := runner.NewRegistry(redact.Runner{Load: func(ctx context.Context, tenant string) (policy.Doc, bool, error) {
		id, err := uuid.Parse(tenant)
		if err != nil {
			return policy.Doc{}, false, err
		}
		return policystore.Load(ctx, pool, id)
	}}, mask.Runner{})
	rdb := queue.NewRedisClient(queue.RedisAddr())
	defer rdb.Close()
	stream := queue.UseRedis(rdb)
	if err := queue.PrepareGroup(context.Background(), stream); err != nil {
		log.Fatalf("worker: prepare group: %v", err)
	}
	go func() {
		if err := queue.ServeMetrics(":9100"); err != nil {
			log.Printf("worker: metrics: %v", err)
		}
	}()
	if err := queue.RunGroup(context.Background(), stream, cfg, queue.Deps{
		Registry:   reg,
		Journal:    store,
		Keys:       keys,
		Receipts:   receipts,
		SigningKey: priv,
		Emit: func(result journal.JobResult) {
			fmt.Println(journal.FormatJobLine(result))
			fmt.Println(result.History)
		},
	}); err != nil {
		log.Fatalf("worker: run: %v", err)
	}
}
